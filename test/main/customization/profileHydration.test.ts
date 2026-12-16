import { expect, it, jest } from "@jest/globals";
import { channel, runSaga, stdChannel, type Task } from "redux-saga";
import { put as putTyped } from "typed-redux-saga/macro";
import { SenderType } from "readium-desktop/common/models/sync";
import { customizationActions, winCommonActions } from "readium-desktop/common/redux/actions";
import type { IProfileUpdateStatus } from "readium-desktop/common/redux/states/customization";
import { getOpenFileFromCliChannel, getOpenUrlWithThoriumSchemeEventChannel } from "readium-desktop/main/event";
import { winActions } from "readium-desktop/main/redux/actions";
import { saga as startEvents, watchProfileImports } from "readium-desktop/main/redux/sagas/event";
import { saga as startLibrary } from "readium-desktop/main/redux/sagas/win/library";
import { saga as restoreProfile } from "readium-desktop/renderer/library/redux/sagas/customization";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("nanoid", () => ({ nanoid: () => "activation" }));
jest.mock("node:fs", () => ({ ...jest.requireActual<typeof import("node:fs")>("node:fs"), existsSync: () => true }));
jest.mock("readium-desktop/main/di", () => ({
    diMainGet: () => ({}), closeProcessLock: { isLock: false },
    getLibraryWindowFromDi: () => ({
        isDestroyed: () => false, isVisible: () => true, isMinimized: () => false,
        show: jest.fn(), webContents: { isDestroyed: () => false },
    }),
}));
jest.mock("readium-desktop/main/redux/sagas/getEventChannel", () => ({
    getAppActivateEventChannel: () => channel(),
    getAndStartCustomizationWellKnownFileWatchingEventChannel: () => channel(),
}));
jest.mock("readium-desktop/main/redux/sagas/catalog", () => ({ getCatalog: jest.fn() }));
jest.mock("readium-desktop/main/redux/sagas/win/browserWindow/createLibraryWindow", () => ({}));
jest.mock("readium-desktop/main/customization/provisioning", () => ({ customizationWellKnownFolder: "profiles" }));
jest.mock("readium-desktop/main/redux/sagas/customization", () => ({}));
jest.mock("readium-desktop/common/constant", () => ({ USER_DATA_FOLDER: "test" }));
jest.mock("readium-desktop/common/services/translator", () => ({}));
jest.mock("readium-desktop/main/catalogUrls", () => ({}));
jest.mock("readium-desktop/main/tools/error", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/api/browser/browse", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/api/opds/feed", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/api/publication/import", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/api/publication/search", () => ({}));
jest.mock("readium-desktop/renderer/common/analytics", () => ({ logEvent: jest.fn() }));
jest.mock("readium-desktop/renderer/common/customization/profileTheme", () => ({ watchProfileTheme: jest.fn() }));
jest.mock("readium-desktop/utils/lcp", () => ({}));
jest.mock("readium-desktop/utils/log", () => ({}));

it("queues file and URL imports through catalog hydration, initial activation and renderer reload", async () => {
    const actions = stdChannel();
    const dispatch = jest.fn();
    const library = { identifier: "library", browserWindowId: 1 };
    const state = {
        win: { session: { library, reader: {} } }, screenReader: {},
        customization: { lock: { state: "IDLE" }, activate: { id: "original" }, updates: [] as IProfileUpdateStatus[] },
    };
    const main = { channel: actions, getState: () => state, dispatch };
    const requests = channel<string>();
    const listener = runSaga(main, watchProfileImports, requests);
    const catalog = jest.requireMock<{ getCatalog: jest.Mock<() => Promise<void>> }>("readium-desktop/main/redux/sagas/catalog");
    let finishCatalog: () => void;
    catalog.getCatalog.mockReturnValueOnce(new Promise((resolve) => { finishCatalog = resolve; }));
    const send = jest.fn();
    const window = { webContents: { send } } as unknown as Electron.BrowserWindow;
    const open = winActions.library.openSucess.build(window, library.identifier);
    const ready = (identifier: string) => actions.put({
        ...winCommonActions.initSuccess.build(), sender: { type: SenderType.Renderer, identifier },
    });
    const tasks = await runSaga(main, function* () {
        const windows: Task[] = yield startLibrary();
        const events: Task[] = yield startEvents(requests);
        return [...windows, ...events];
    }).toPromise();
    try {
        actions.put(open);
        getOpenFileFromCliChannel().put("a.thorium");
        getOpenUrlWithThoriumSchemeEventChannel().put("thorium://customization-profile/example.org:8443/b%20c.thorium?edition=2");
        ready("reader");
        expect(send).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();

        state.customization = {
            lock: { state: "IDLE" }, activate: { id: "current" },
            updates: [{ id: "current", revision: "v1", requestId: "attempt", status: "checking" }],
        };
        finishCatalog();
        await Promise.resolve();
        expect(send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            payload: expect.objectContaining({ customization: state.customization }),
        }));
        state.customization.lock.state = "ACTIVATING";
        ready(library.identifier);
        expect(dispatch).not.toHaveBeenCalled();
        state.customization.lock.state = "IDLE";
        actions.put(customizationActions.lock.build("IDLE"));
        expect(dispatch.mock.calls).toEqual([
            [customizationActions.acquire.build("a.thorium")],
            [customizationActions.acquire.build("https://example.org:8443/b%20c.thorium?edition=2")],
        ]);

        state.customization.updates[0] = {
            ...state.customization.updates[0], status: "completed", outcome: "unavailable", lastChecked: 1000, nextRetry: 601000,
        };
        actions.put(open);
        expect(send).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
            payload: expect.objectContaining({ customization: state.customization }),
        }));
        getOpenFileFromCliChannel().put("c.thorium");
        ready("reader");
        expect(dispatch).toHaveBeenCalledTimes(2);
        ready(library.identifier);
        expect(dispatch).toHaveBeenNthCalledWith(3, customizationActions.acquire.build("c.thorium"));
    } finally {
        listener.cancel();
        for (const task of tasks) task.cancel();
    }
});

it("finishes an interrupted renderer activation before announcing readiness without polling again", async () => {
    const dispatch = jest.fn();
    const customization = {
        activate: { id: "a" }, lock: { state: "ACTIVATING", lockInfo: { id: "a", uuid: "pending" } }, history: [] as const,
        provision: [{ id: "a", revision: "verified", version: 1, presentation: { identifier: "a" } }],
    };
    const fetch = jest.spyOn(globalThis, "fetch");
    try {
        await runSaga({ dispatch, getState: () => ({ customization }) }, function* () {
            yield restoreProfile();
            yield* putTyped(winCommonActions.initSuccess.build());
        }).toPromise();
        expect(dispatch).not.toHaveBeenCalledWith(customizationActions.activating.build("a"));
        expect(fetch).not.toHaveBeenCalled();
        expect(dispatch).toHaveBeenCalledWith(customizationActions.welcomeScreen.build(true));
        expect(dispatch.mock.calls.slice(-2)).toEqual([
            [customizationActions.lock.releaseActivation("pending")],
            [winCommonActions.initSuccess.build()],
        ]);
    } finally {
        fetch.mockRestore();
    }
});

it.each(["", "a"])("releases an orphaned activation before readiness when the active id is %p", async (id) => {
    const dispatch = jest.fn();
    const customization = {
        activate: { id }, lock: { state: "ACTIVATING", lockInfo: { id: "a", uuid: "pending" } },
        history: [] as const, provision: [] as const,
    };
    await runSaga({ dispatch, getState: () => ({ customization }) }, function* () {
        yield restoreProfile();
        yield* putTyped(winCommonActions.initSuccess.build());
    }).toPromise();
    expect(dispatch.mock.calls).toEqual([
        [customizationActions.lock.releaseActivation("pending")],
        [winCommonActions.initSuccess.build()],
    ]);
});
