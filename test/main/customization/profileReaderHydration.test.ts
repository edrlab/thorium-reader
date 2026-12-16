import { expect, it, jest } from "@jest/globals";
import { ipcRenderer } from "electron";
import { readFileSync } from "node:fs";
import { applyMiddleware, combineReducers, createStore, type Middleware } from "redux";
import createSagaMiddleware, { runSaga, stdChannel, type Task } from "redux-saga";
import { readerIpc, syncIpc } from "readium-desktop/common/ipc";
import { SenderType } from "readium-desktop/common/models/sync";
import type { ICustomizationManifest } from "readium-desktop/common/readium/customization/manifest";
import { customizationActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import { getReaderWindowFromDi } from "readium-desktop/main/di";
import { winActions } from "readium-desktop/main/redux/actions";
import { reduxSyncMiddleware as mainSync } from "readium-desktop/main/redux/middleware/sync";
import { saga as startReaderWindows } from "readium-desktop/main/redux/sagas/win/reader";
import { watchProfileTheme } from "readium-desktop/renderer/common/customization/profileTheme";
import { reduxSyncMiddleware as readerSync } from "readium-desktop/renderer/reader/redux/middleware/sync";
import { readerConfigReducer } from "readium-desktop/renderer/reader/redux/reducers/readerConfig";
import { readerLocatorReducer } from "readium-desktop/renderer/reader/redux/reducers/readerLocator";
import { saga as startReaderIpc } from "readium-desktop/renderer/reader/redux/sagas/ipc";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn(), send: jest.fn() } }));
jest.mock("readium-desktop/main/di", () => {
    const getAllTags = jest.fn();
    return {
        getReaderWindowFromDi: jest.fn(), getAllTags,
        diMainGet: () => ({ getAllTags, readJsonObj: jest.fn(), writeJsonObj: jest.fn(), getFileLastModifiedTime: jest.fn() }),
    };
});
jest.mock("readium-desktop/main/db/sqlite/note", () => ({ sqliteTableSelectAllNotesWherePubId: () => [] as const }));
jest.mock("readium-desktop/main/redux/sagas/opdsProgression", () => ({}));
jest.mock("readium-desktop/main/services/opdsProgression", () => ({}));
jest.mock("readium-desktop/main/tools/error", () => ({}));
jest.mock("readium-desktop/common/readerConfig/resolveEffectiveReaderConfig", () => ({ resolveEffectiveReaderConfig: () => ({}) }));

const presentation: ICustomizationManifest = JSON.parse(readFileSync("test/customization/profile/troublion/manifest.json", "utf8"));
const profile: ICustomizationProfileProvisioned = {
    id: presentation.identifier, fileName: "profile.thorium", version: 1, revision: "v1", presentation,
    title: presentation.title, description: presentation.description, selfLinkUrl: "", opdsPublicationView: [],
};

it("hydrates a new reader from the active profile at send time, after pending publication data", async () => {
    const channel = stdChannel();
    const state = {
        screenReader: {}, i18n: { locale: "en" }, reader: {},
        win: { session: { reader: { reader1: { reduxState: { info: {} } } } } },
        customization: { activate: { id: "" }, provision: [profile], updates: [{ status: "checking" }] },
    };
    const { getAllTags } = jest.requireMock<{ getAllTags: jest.Mock<() => Promise<string[]>> }>("readium-desktop/main/di");
    let finish: (tags: string[]) => void;
    getAllTags.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const send = jest.fn();
    const window = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send } } as unknown as Electron.BrowserWindow;
    const tasks = await runSaga({ channel, getState: () => state }, function* () {
        const listeners: Task[] = yield startReaderWindows();
        return listeners;
    }).toPromise<Task[]>();
    try {
        channel.put(winActions.reader.openSucess.build(window, "reader1", "book"));
        expect(getAllTags).toHaveBeenCalledTimes(1);
        expect(send).not.toHaveBeenCalled();
        const snapshot = { activate: { id: profile.id }, provision: [{ ...profile, version: 2, revision: "v2" }] };
        state.customization = { ...snapshot, updates: [{ status: "completed" }] };
        finish([]);
        await Promise.resolve();
        expect(send).toHaveBeenCalledWith(readerIpc.CHANNEL, expect.objectContaining({
            payload: expect.objectContaining({ customization: snapshot }),
        }));
    } finally {
        for (const task of tasks) task.cancel();
    }
});

it("delivers profile updates, switching and deletion to all open readers without echoing IPC", async () => {
    const readers = [{ identifier: "reader1" }, { identifier: "reader2" }];
    const stores = await Promise.all(readers.map(async () => {
        const saga = createSagaMiddleware();
        const store = createStore(combineReducers({
            customization: combineReducers({
                activate: customizationPackageActivatingReducer,
                provision: customizationPackageProvisioningReducer,
            }),
            reader: combineReducers({ config: readerConfigReducer, locator: readerLocatorReducer }),
        }), applyMiddleware(readerSync as Middleware, saga));
        const ipc = await saga.run(function* () {
            const listener: Task = yield startReaderIpc();
            return listener;
        }).toPromise<Task>();
        const overrides = new Map<string, string>();
        const theme = saga.run(watchProfileTheme, {
            setProperty: (name, value) => overrides.set(name, value),
            removeProperty: (name) => {
                overrides.delete(name);
                return "";
            },
        });
        return { store, reader: store.getState().reader, overrides, ipc, theme };
    }));
    const windows = readers.map(({ identifier }, index) => {
        const [channel, receive] = jest.mocked(ipcRenderer.on).mock.calls[index];
        expect(channel).toBe(syncIpc.CHANNEL);
        return {
            identifier, isDestroyed: () => false,
            webContents: {
                isDestroyed: () => false, isCrashed: () => false,
                send: (name: string, message: syncIpc.EventPayload) => {
                    if (name === channel) receive({} as Electron.IpcRendererEvent, structuredClone(message));
                },
            },
        };
    });
    jest.mocked(getReaderWindowFromDi).mockImplementation((id) => windows.find((win) => win.identifier === id) as unknown as Electron.BrowserWindow);
    const dispatch = mainSync({
        dispatch: jest.fn(), getState: () => ({ win: { session: { library: {}, reader: readers } } }),
    } as unknown as Parameters<typeof mainSync>[0])(jest.fn());
    try {
        dispatch(customizationActions.provisioning.build([profile], []));
        dispatch({ ...customizationActions.activating.build(profile.id), sender: { type: SenderType.Renderer, identifier: "library" } });
        for (const { store } of stores) expect(store.getState().customization.activate.id).toBe("");
        dispatch(customizationActions.activating.build(profile.id));
        const updated = { ...profile, version: 2, revision: "v2", presentation: structuredClone(presentation) };
        updated.presentation.theme.color.dark.primary = "#123456";
        dispatch(customizationActions.provisioning.build([updated], []));
        for (const { store, overrides } of stores) {
            expect(store.getState().customization).toEqual({ activate: { id: profile.id }, provision: [updated] });
            expect(overrides.get("--theme-primary_dark")).toBe("#123456");
        }
        const other = { ...profile, id: "another", revision: "other", presentation: { ...presentation, identifier: "another" } };
        dispatch(customizationActions.provisioning.build([updated, other], []));
        dispatch(customizationActions.activating.build(other.id));
        for (const { overrides } of stores) expect(overrides.get("--theme-primary_dark")).toBe(presentation.theme.color.dark.primary);
        dispatch(customizationActions.provisioning.build([updated], []));
        dispatch(customizationActions.activating.build(""));
        for (const { store, overrides, reader } of stores) {
            expect(store.getState().customization).toEqual({ activate: { id: "" }, provision: [updated] });
            expect(overrides.size).toBe(0);
            expect(store.getState().reader).toBe(reader);
        }
        expect(ipcRenderer.send).not.toHaveBeenCalled();
    } finally {
        for (const { ipc, theme } of stores) {
            ipc.cancel();
            theme.cancel();
        }
    }
});
