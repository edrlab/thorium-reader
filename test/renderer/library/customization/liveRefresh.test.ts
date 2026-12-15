import { afterEach, expect, it, jest } from "@jest/globals";
import { ipcRenderer } from "electron";
import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { applyMiddleware, combineReducers, createStore, type Middleware } from "redux";
import createSagaMiddleware, { type Task } from "redux-saga";
import type { ICustomizationManifest } from "readium-desktop/common/readium/customization/manifest";
import { SenderType } from "readium-desktop/common/models/sync";
import { customizationActions, toastActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageActivatingLockReducer } from "readium-desktop/common/redux/reducers/customization/lock";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import { customizationPackageUpdatesReducer } from "readium-desktop/common/redux/reducers/customization/updates";
import { customizationPackageWelcomeScreenReducer } from "readium-desktop/common/redux/reducers/customization/welcomeScreen";
import type { ICustomizationProfileHistory, ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import { logEvent } from "readium-desktop/renderer/common/analytics";
import { buildProfileCatalogRootIdentifier } from "readium-desktop/renderer/library/customization/route";
import { reduxSyncMiddleware } from "readium-desktop/renderer/library/redux/middleware/sync";
import { saga as libraryProfiles } from "readium-desktop/renderer/library/redux/sagas/customization";
import { saga as libraryHistory } from "readium-desktop/renderer/library/redux/sagas/history";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({ ipcRenderer: { send: jest.fn() } }));
jest.mock("readium-desktop/common/services/translator", () => ({ getTranslator: () => ({ translate: (key: string) => key }) }));
jest.mock("readium-desktop/renderer/common/analytics", () => ({ logEvent: jest.fn() }));
jest.mock("readium-desktop/renderer/library/opds/route", () => ({ buildOpdsBrowserRoute: jest.fn() }));

const manifest: ICustomizationManifest = JSON.parse(readFileSync("test/customization/profile/troublion/manifest.json", "utf8"));
const catalog = "https://example.org/catalog";
const a: ICustomizationProfileProvisioned = {
    id: manifest.identifier, fileName: "a.thorium", title: manifest.title, description: manifest.description,
    version: 1, revision: "a1", selfLinkUrl: "https://example.org/update", opdsPublicationView: [],
    presentation: { ...manifest, links: [{ rel: "catalog", href: catalog, properties: {} }] },
};
const b = {
    ...a, id: "b", revision: "b1", fileName: "b.thorium",
    presentation: { ...a.presentation, identifier: "b", links: [] as ICustomizationManifest["links"] },
};
const updated = {
    ...a, version: 2, revision: "a2",
    presentation: { ...a.presentation, links: [] as ICustomizationManifest["links"], theme: { color: {
        dark: { ...manifest.theme.color.dark, background: "#111122" },
        light: { ...manifest.theme.color.light, primary: "#236942" },
    } } },
};
const tasks: Task[] = [];
const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
let dom: JSDOM;

async function openLibrary(history: ICustomizationProfileHistory[], restoring = false) {
    dom = new JSDOM("<!doctype html><button>Continue</button>");
    Object.defineProperty(globalThis, "document", { configurable: true, value: dom.window.document });
    const middleware = createSagaMiddleware();
    const actions = jest.fn();
    const observe: Middleware = () => (next) => (action) => {
        actions(action);
        return next(action);
    };
    const pathname = "/opds/" + buildProfileCatalogRootIdentifier(catalog) + "/browse/1/title/feed";
    const store = createStore(combineReducers({
        win: () => ({ identifier: "library" }),
        reader: () => ({}),
        router: () => ({ location: { pathname } }),
        customization: combineReducers({
            activate: customizationPackageActivatingReducer,
            provision: customizationPackageProvisioningReducer,
            updates: customizationPackageUpdatesReducer,
            welcomeScreen: customizationPackageWelcomeScreenReducer,
            lock: customizationPackageActivatingLockReducer,
            history: () => history,
        }),
    }), applyMiddleware(reduxSyncMiddleware as Middleware, observe, middleware));
    store.dispatch(customizationActions.provisioning.build([a, b], []));
    store.dispatch(customizationActions.activating.build(a.id));
    if (restoring) store.dispatch(customizationActions.lock.build("DOWNLOAD", { uuid: "pending" }));
    tasks.push(...await middleware.run(function* () {
        const theme: Task[] = yield libraryProfiles();
        const navigation: Task[] = yield libraryHistory();
        return [...theme, ...navigation];
    }).toPromise<Task[]>());
    return { ...store, actions, style: document.documentElement.style };
}

afterEach(() => {
    for (const task of tasks.splice(0)) task?.cancel();
    dom.window.close();
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else Reflect.deleteProperty(globalThis, "document");
    jest.restoreAllMocks();
    jest.clearAllMocks();
});

it("updates both palettes and catalog links without repeating the startup activation or moving focus", async () => {
    const fetch = jest.spyOn(globalThis, "fetch");
    const { actions, dispatch, getState, style } = await openLibrary([{ id: a.id, version: 1 }]);
    expect(actions).toHaveBeenCalledWith(customizationActions.requestActivation.build(a.id, true));
    expect(actions).toHaveBeenCalledWith(customizationActions.triggerOpdsAuth.build(catalog, "", a.id));
    expect(logEvent).toHaveBeenCalledWith("profile_activate");
    expect(logEvent).toHaveBeenCalledWith("page_view", expect.objectContaining({ page_title: "Profile Catalog" }));
    const button = document.querySelector("button");
    button.focus();
    const write = jest.spyOn(style, "setProperty");
    actions.mockClear();
    jest.mocked(logEvent).mockClear();
    // IPC replaces object references even when only the inactive profile changed.
    dispatch(customizationActions.provisioning.build([structuredClone(a), { ...b, revision: "b2" }], []));
    expect(write).not.toHaveBeenCalled();
    dispatch(customizationActions.provisioning.build([updated, b], []));
    expect(style.getPropertyValue("--theme-primary_light")).toBe("#236942");
    expect(style.getPropertyValue("--theme-background_dark")).toBe("#111122");
    expect(getState().customization.provision[0].presentation.links).toEqual([]);
    expect(getState().customization.welcomeScreen.enable).toBe(false);
    expect(actions).toHaveBeenCalledTimes(2);
    expect(logEvent).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);

    dispatch(customizationActions.activating.build(a.id));
    expect(getState().customization.welcomeScreen.enable).toBe(true);
    expect(logEvent).toHaveBeenCalledTimes(1);
});

it("sends only the selected update identity and receives progress without activation, login or analytics", async () => {
    const { dispatch, getState, actions } = await openLibrary([]);
    const before = getState().customization;
    jest.mocked(ipcRenderer.send).mockClear();
    jest.mocked(logEvent).mockClear();
    actions.mockClear();
    const check = customizationActions.checkUpdate.build(b.id, b.revision);
    dispatch(check);
    expect(ipcRenderer.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ payload: { action: check } }));
    const status = { id: b.id, revision: b.revision, requestId: "one", status: "checking" as const };
    const sender = { type: SenderType.Main };
    dispatch({ ...customizationActions.updateStatus.build(status), sender });
    const complete = { ...status, status: "completed" as const, outcome: "unchanged" as const, lastChecked: Date.now() };
    dispatch({ ...customizationActions.updateStatus.build(complete), sender });
    expect(getState().customization).toEqual({ ...before, updates: [complete] });
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
    expect(actions).toHaveBeenCalledTimes(3);
    expect(logEvent).not.toHaveBeenCalled();
});

it("rejects local switches before Redux and IPC while allowing the main process to complete an import", async () => {
    const { actions, dispatch, getState, style } = await openLibrary([], true);
    const initial = getState().customization;
    actions.mockClear();
    jest.mocked(ipcRenderer.send).mockClear();
    dispatch(customizationActions.requestActivation.build(b.id));
    dispatch(customizationActions.requestActivation.build(""));
    expect(actions).toHaveBeenCalledTimes(2);
    expect(actions).toHaveBeenCalledWith(expect.objectContaining({
        type: toastActions.openRequest.ID, payload: expect.objectContaining({ data: "message.notifications.profileBusy" }),
    }));
    expect(ipcRenderer.send).not.toHaveBeenCalled();
    expect(getState().customization).toBe(initial);
    expect(style.getPropertyValue("--theme-primary_light")).toBe(manifest.theme.color.light.primary);

    const sender = { type: SenderType.Main };
    dispatch({ ...customizationActions.lock.build("ACTIVATING", { id: b.id, uuid: "pending" }), sender });
    dispatch({ ...customizationActions.activating.build(b.id), sender });
    expect(getState().customization).toMatchObject({ activate: { id: b.id }, lock: { state: "IDLE" } });
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
    expect(ipcRenderer.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        payload: { action: customizationActions.lock.releaseActivation("pending") },
    }));
});

it("keeps the active profile and welcome state until main confirms a switch even when the renderer appears idle", async () => {
    const { dispatch, getState } = await openLibrary([{ id: a.id, version: 1 }]);
    const initial = getState().customization;
    jest.mocked(ipcRenderer.send).mockClear();
    jest.mocked(logEvent).mockClear();
    const request = customizationActions.requestActivation.build(b.id);
    dispatch(request);
    expect(ipcRenderer.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ payload: { action: request } }));
    expect(getState().customization).toBe(initial);
    expect(logEvent).not.toHaveBeenCalled();
    dispatch({ ...customizationActions.activating.build(b.id), sender: { type: SenderType.Main } });
    expect(getState().customization).toMatchObject({ activate: { id: b.id }, welcomeScreen: { enable: true } });
    expect(logEvent).toHaveBeenCalledWith("profile_activate");
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
});

it("uses the current revision during an unrelated import and clears overrides on removal, even before deactivation", async () => {
    const { actions, dispatch, getState, style } = await openLibrary([], true);
    expect(style.getPropertyValue("--theme-primary_light")).toBe(manifest.theme.color.light.primary);
    const lock = getState().customization.lock;
    actions.mockClear();
    dispatch(customizationActions.provisioning.build([{ ...updated, version: 1 }, b], []));
    expect(style.getPropertyValue("--theme-primary_light")).toBe("#236942");
    dispatch(customizationActions.provisioning.build([b], []));
    expect(style.getPropertyValue("--theme-primary_light")).toBe("");
    expect(style.getPropertyValue("--theme-background_dark")).toBe("");
    expect(getState().customization.lock).toBe(lock);
    expect(actions).toHaveBeenCalledTimes(2);
});

it("respects welcome suppression across replacements and ignores later changes to the previously active profile", async () => {
    const { dispatch, getState, style } = await openLibrary([{ id: a.id, version: undefined }]);
    dispatch(customizationActions.provisioning.build([updated, b], []));
    dispatch(customizationActions.activating.build(a.id));
    expect(getState().customization.welcomeScreen.enable).toBe(false);
    dispatch(customizationActions.activating.build(b.id));
    dispatch(customizationActions.provisioning.build([{ ...updated, revision: "a3", version: 3 }, b], []));
    expect(getState().customization.welcomeScreen.enable).toBe(true);
    expect(style.getPropertyValue("--theme-primary_light")).toBe(manifest.theme.color.light.primary);
    dispatch(customizationActions.activating.build(""));
    expect(getState().customization.welcomeScreen.enable).toBe(false);
    expect(style.getPropertyValue("--theme-primary_light")).toBe("");
});
