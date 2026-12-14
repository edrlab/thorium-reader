import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { applyMiddleware, combineReducers, createStore } from "redux";
import createSagaMiddleware from "redux-saga";
import { customizationActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageActivatingLockReducer } from "readium-desktop/common/redux/reducers/customization/lock";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import {
    customizationPackageProvisioning, customizationPackageProvisioningFromFolder,
} from "readium-desktop/main/customization/provisioning";
import {
    acquireProvisionsActivates, fileProvisionning, sagaCustomizationProfileProvisioning,
} from "readium-desktop/main/redux/sagas/customization";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({}));
jest.mock("nanoid", () => ({ nanoid: () => "test" }));
jest.mock("readium-desktop/common/services/translator", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/opdsAuthentication", () => ({}));
jest.mock("readium-desktop/main/tools/error", () => ({}));
jest.mock("../../../../src/main/di", () => ({}));
jest.mock("@r2-lcp-js/serializable", () => ({}));
jest.mock("@r2-opds-js/opds/opds2/opds2-publication", () => ({}));
jest.mock("readium-desktop/common/constant", () => ({ USER_DATA_FOLDER: "test" }));
jest.mock("node:fs", () => {
    const fs = jest.requireActual<typeof import("node:fs")>("node:fs");
    return {
        ...fs,
        mkdirSync: jest.fn(),
        existsSync: (file: string) => String(file).endsWith(".thorium") || fs.existsSync(file),
        statSync: (file: string) => String(file).endsWith(".thorium") ? { isFile: (): boolean => true, size: 1024 } : fs.statSync(file),
        promises: { ...fs.promises, copyFile: () => Promise.resolve(), access: () => Promise.resolve() },
    };
});
jest.mock("readium-desktop/main/customization/provisioning", () => ({
    ...jest.requireActual<typeof import("readium-desktop/main/customization/provisioning")>(
        "readium-desktop/main/customization/provisioning",
    ),
    customizationPackageProvisioning: jest.fn(),
    customizationPackageProvisioningFromFolder: jest.fn(),
}));

const verify = jest.mocked(customizationPackageProvisioning);
const scan = jest.mocked(customizationPackageProvisioningFromFolder);
const a: ICustomizationProfileProvisioned = {
    id: "a", fileName: "a.thorium", version: 1, title: "A", description: "", opdsPublicationView: [], selfLinkUrl: "",
};
const b = { ...a, id: "b", fileName: "b.thorium", title: "B" };

function profileStore() {
    const middleware = createSagaMiddleware();
    const store = createStore(combineReducers({
        customization: combineReducers({
            activate: customizationPackageActivatingReducer,
            lock: customizationPackageActivatingLockReducer,
            provision: customizationPackageProvisioningReducer,
        }),
    }), applyMiddleware(middleware));
    return { ...store, run: middleware.run };
}

function delayVerification() {
    let finish: (profile: ICustomizationProfileProvisioned) => void;
    verify.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    return finish;
}

describe("asynchronous customization provisioning", () => {
    beforeEach(() => jest.clearAllMocks());

    it("merges overlapping verifications in completion order without losing the faster result", async () => {
        const store = profileStore();
        const finish = delayVerification();
        verify.mockResolvedValueOnce(b);
        const slow = store.run(fileProvisionning, a.fileName);
        await store.run(fileProvisionning, b.fileName).toPromise();
        expect(store.getState().customization.provision).toEqual([b]);
        finish(a);
        await slow.toPromise();
        expect(store.getState().customization.provision).toEqual([a, b]);
    });

    it.each([
        [a.id, b.id, b.id],
        [b.id, a.id, ""],
    ])("checks the active profile after a switch from %s to %s during a failed verification", async (initial, selected, expected) => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([a, b], []));
        store.dispatch(customizationActions.activating.build(initial));
        verify.mockResolvedValueOnce({ fileName: a.fileName, error: true, message: "Invalid signature" });
        const task = store.run(fileProvisionning, a.fileName);
        store.dispatch(customizationActions.activating.build(selected));
        await task.toPromise();
        expect(store.getState().customization).toMatchObject({ provision: [b], activate: { id: expected } });
    });

    it.each(["replacement", "removal"])("ignores an older verification after a %s of the same file", async (event) => {
        const store = profileStore();
        const newer = { ...a, version: 2 };
        const removed = event === "removal";
        store.dispatch(customizationActions.provisioning.build([a], []));
        store.dispatch(customizationActions.activating.build(a.id));
        const finish = delayVerification();
        const slow = store.run(fileProvisionning, a.fileName);
        if (!removed) verify.mockResolvedValueOnce(newer);
        await store.run(fileProvisionning, a.fileName, removed).toPromise();
        finish(a);
        await slow.toPromise();
        expect(verify).toHaveBeenCalledTimes(removed ? 1 : 2);
        expect(store.getState().customization).toMatchObject({
            provision: removed ? [] : [newer], activate: { id: removed ? "" : a.id },
        });
    });

    it("lets a slow watcher finish when the acquisition fallback fires for the same file", async () => {
        jest.useFakeTimers();
        try {
            const store = profileStore();
            const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(a.fileName));
            await jest.advanceTimersByTimeAsync(100);
            const { fileName } = store.getState().customization.lock.lockInfo;
            const finish = delayVerification();
            const watcher = store.run(fileProvisionning, fileName);
            await jest.advanceTimersByTimeAsync(10000);
            expect(verify).toHaveBeenCalledTimes(1);
            finish({ ...a, fileName });
            await Promise.all([watcher.toPromise(), acquire.toPromise()]);
            expect(store.getState().customization).toMatchObject({ provision: [{ fileName }], activate: { id: a.id } });
        } finally {
            jest.useRealTimers();
        }
    });

    it("validates the current activation against the completed startup scan", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([a], []));
        store.dispatch(customizationActions.activating.build(a.id));
        scan.mockResolvedValueOnce([[b], []]);
        const task = store.run(sagaCustomizationProfileProvisioning);
        store.dispatch(customizationActions.activating.build(b.id));
        await task.toPromise();
        expect(store.getState().customization).toMatchObject({ provision: [b], activate: { id: b.id } });
    });
});
