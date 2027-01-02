import { afterEach, expect, jest, test } from "@jest/globals";
import { ipcRenderer } from "electron";
import { readFileSync } from "node:fs";
import { applyMiddleware, combineReducers, legacy_createStore as createStore, type Middleware } from "redux";
import createSagaMiddleware, { type Task } from "redux-saga";
import { ToastType } from "readium-desktop/common/models/toast";
import type { ICustomizationManifest } from "readium-desktop/common/readium/customization/manifest";
import { customizationActions as profiles, toastActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageActivatingLockReducer } from "readium-desktop/common/redux/reducers/customization/lock";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import { customizationPackageWelcomeScreenReducer } from "readium-desktop/common/redux/reducers/customization/welcomeScreen";
import { toastReducer } from "readium-desktop/common/redux/reducers/toast";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import { saga } from "readium-desktop/renderer/library/redux/sagas/customization";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({ ipcRenderer: { send: jest.fn() } }));
jest.mock("readium-desktop/common/services/translator", () => ({ getTranslator: () => ({ translate: (key: string) => key }) }));
jest.mock("readium-desktop/renderer/common/customization/profileTheme", () => ({ watchProfileTheme: jest.fn() }));

const manifest: ICustomizationManifest = JSON.parse(readFileSync("test/customization/profile/troublion/manifest.json", "utf8"));
const catalog = "https://example.org/catalog";
const profile: ICustomizationProfileProvisioned = {
    id: manifest.identifier, title: manifest.title, description: manifest.description, fileName: "profile.thorium",
    revision: "verified", version: 1, selfLinkUrl: "https://example.org/profile", opdsPublicationView: [],
    presentation: { ...manifest, links: [{ rel: "catalog", href: catalog, properties: {} }] },
};
const failed = toastActions.openRequest.build(ToastType.Error, "message.notifications.profileActivationFailed");
const tasks: Task[] = [];

afterEach(() => {
    tasks.splice(0).forEach(task => task?.cancel());
    jest.resetAllMocks();
});

function libraryWithPendingActivation(lockId = profile.id) {
    const middleware = createSagaMiddleware();
    const actions = jest.fn();
    const observe: Middleware = () => next => action => {
        actions(action);
        return next(action);
    };
    const store = createStore(combineReducers({
        toast: toastReducer,
        customization: combineReducers({
            activate: customizationPackageActivatingReducer,
            lock: customizationPackageActivatingLockReducer,
            provision: customizationPackageProvisioningReducer,
            welcomeScreen: customizationPackageWelcomeScreenReducer,
            history: () => [] as const,
        }),
    }), applyMiddleware(observe, middleware));
    store.dispatch(profiles.provisioning.build([profile], []));
    store.dispatch(profiles.activating.build(profile.id));
    store.dispatch(profiles.lock.build("ACTIVATING", { id: lockId, uuid: "pending" }));
    actions.mockClear();
    const start = async () => {
        tasks.push(...await middleware.run(saga).toPromise<Task[]>());
    };
    return { ...store, actions, start };
}

test("an IPC failure while resuming activation reports the error and releases the lock without polling again", async () => {
    const { actions, getState, start } = libraryWithPendingActivation();
    jest.mocked(ipcRenderer.send).mockImplementationOnce(() => { throw new Error("IPC unavailable"); });
    await start();
    expect(actions.mock.calls).toEqual([
        [profiles.welcomeScreen.build(true)],
        [profiles.triggerOpdsAuth.build(catalog, "", profile.id)],
        [failed],
        [profiles.lock.releaseActivation("pending")],
    ]);
    expect(getState().customization.lock.state).toBe("IDLE");
});

test("an older activation cannot release a replacement lock for the same profile", async () => {
    const { actions, dispatch, getState, start, subscribe } = libraryWithPendingActivation();
    const replacement = profiles.lock.build("ACTIVATING", { id: profile.id, uuid: "replacement" });
    const unsubscribe = subscribe(() => {
        if (getState().customization.welcomeScreen.enable) {
            unsubscribe();
            dispatch(replacement);
        }
    });
    await start();
    expect(getState().customization.lock).toEqual(replacement.payload);
    // The reducer also rejects stale releases. No stale action should reach main in the first place.
    expect(actions).not.toHaveBeenCalledWith(profiles.lock.releaseActivation("pending"));
    dispatch(profiles.activating.build(profile.id));
    expect(actions).toHaveBeenLastCalledWith(profiles.lock.releaseActivation("replacement"));
    expect(getState().customization.lock.state).toBe("IDLE");
});

test("startup releases an obsolete lock before requesting activation of the selected profile", async () => {
    const { actions, start } = libraryWithPendingActivation("obsolete");
    await start();
    expect(actions.mock.calls).toEqual([
        [profiles.lock.releaseActivation("pending")],
        [profiles.requestActivation.build(profile.id, true)],
        [profiles.welcomeScreen.build(true)],
        [profiles.triggerOpdsAuth.build(catalog, "", profile.id)],
    ]);
});

test("removing a profile before activation completes releases its lock without triggering another login", async () => {
    const { actions, dispatch, getState, start } = libraryWithPendingActivation();
    await start();
    dispatch(profiles.lock.build("ACTIVATING", { id: profile.id, uuid: "retry" }));
    dispatch(profiles.provisioning.build([], []));
    actions.mockClear();
    const activation = profiles.activating.build(profile.id);
    dispatch(activation);
    expect(actions.mock.calls).toEqual([[activation], [failed], [profiles.lock.releaseActivation("retry")]]);
    expect(getState().toast).toMatchObject({ open: true, type: ToastType.Error });
    expect(getState().customization.lock.state).toBe("IDLE");
});
