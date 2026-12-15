import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as path from "node:path";
import { applyMiddleware, combineReducers, createStore, type UnknownAction } from "redux";
import createSagaMiddleware from "redux-saga";
import { customizationActions, toastActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageActivatingLockReducer } from "readium-desktop/common/redux/reducers/customization/lock";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import {
    customizationPackageProvisioning, customizationPackageProvisioningFromFolder, isProfileFileCurrent,
} from "readium-desktop/main/customization/provisioning";
import { transferProfile } from "readium-desktop/main/customization/transfer";
import {
    acquireProvisionsActivates, deleteProfile, fileProvisionning, sagaCustomizationProfileProvisioning, updateProfile,
} from "readium-desktop/main/redux/sagas/customization";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({}));
jest.mock("nanoid", () => ({ nanoid: () => "test" }));
jest.mock("readium-desktop/common/services/translator", () => ({ getTranslator: () => ({ translate: (key: string) => key }) }));
jest.mock("readium-desktop/main/network/http", () => ({ httpGet: jest.fn() }));
jest.mock("readium-desktop/main/customization/transfer", () => ({
    ...jest.requireActual<typeof import("readium-desktop/main/customization/transfer")>("readium-desktop/main/customization/transfer"),
    transferProfile: jest.fn(),
}));
jest.mock("readium-desktop/main/redux/sagas/opdsAuthentication", () => ({}));
jest.mock("readium-desktop/main/tools/error", () => ({}));
jest.mock("../../../../src/main/di", () => ({}));
jest.mock("@r2-lcp-js/serializable", () => ({}));
jest.mock("@r2-opds-js/opds/opds2/opds2-publication", () => ({}));
jest.mock("readium-desktop/common/constant", () => ({ USER_DATA_FOLDER: "test" }));
jest.mock("node:fs", () => ({
    ...jest.requireActual<typeof import("node:fs")>("node:fs"),
    mkdirSync: jest.fn(), renameSync: jest.fn(), rmSync: jest.fn(), unlinkSync: jest.fn(),
}));
jest.mock("readium-desktop/main/customization/provisioning", () => ({
    ...jest.requireActual<typeof import("readium-desktop/main/customization/provisioning")>(
        "readium-desktop/main/customization/provisioning",
    ),
    customizationPackageProvisioning: jest.fn(),
    customizationPackageProvisioningFromFolder: jest.fn(),
    isProfileFileCurrent: jest.fn(() => true),
}));

const verify = jest.mocked(customizationPackageProvisioning);
const scan = jest.mocked(customizationPackageProvisioningFromFolder);
const transfer = jest.mocked(transferProfile);
const a: ICustomizationProfileProvisioned = {
    id: "a", fileName: "a.thorium", version: 1, title: "A", description: "", opdsPublicationView: [], selfLinkUrl: "",
};
const b = { ...a, id: "b", fileName: "b.thorium", title: "B" };

function profileStore() {
    const middleware = createSagaMiddleware();
    const store = createStore(combineReducers({
        toast: (state = "", action: UnknownAction) =>
            action.type === toastActions.openRequest.ID ? (action as toastActions.openRequest.TAction).payload.data : state,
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
        await store.run(fileProvisionning, a.fileName, removed ? "unlink" : "change").toPromise();
        finish(a);
        await slow.toPromise();
        expect(verify).toHaveBeenCalledTimes(removed ? 1 : 2);
        expect(store.getState().customization).toMatchObject({
            provision: removed ? [] : [newer], activate: { id: removed ? "" : a.id },
        });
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

    it("falls back to the default profile if the startup directory cannot be read", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.activating.build(a.id));
        scan.mockRejectedValueOnce(new Error("EACCES"));
        await store.run(sagaCustomizationProfileProvisioning).toPromise();
        expect(store.getState().customization).toMatchObject({ provision: [], activate: { id: "" } });
    });
});

describe("staged profile updates", () => {
    const installed = { ...a, selfLinkUrl: "https://example.org/a.thorium" };
    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        transfer.mockResolvedValue(1024);
    });
    afterEach(() => jest.useRealTimers());

    it.each(["removed", "unlinked", "superseded"])("discards the candidate when the source is %s during verification", async (event) => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([installed], []));
        const finish = delayVerification();
        const update = store.run(updateProfile, a.id);
        await jest.advanceTimersByTimeAsync(0);
        const [, stagedPath] = transfer.mock.calls[0];
        expect(path.extname(stagedPath)).not.toBe(".thorium");
        const [fileName] = verify.mock.calls[0];
        expect(fileName).toBe(path.basename(stagedPath));
        if (event === "unlinked") {
            jest.mocked(isProfileFileCurrent).mockReturnValueOnce(false);
        } else {
            const profiles = event === "removed" ? [] : [{ ...installed, version: 3, fileName: "replacement.thorium" }];
            store.dispatch(customizationActions.provisioning.build(profiles, []));
        }
        const previous = store.getState().customization;
        finish({ ...installed, fileName, version: 2 });
        await update.toPromise();
        expect(fs.renameSync).not.toHaveBeenCalled();
        expect(fs.rmSync).toHaveBeenCalledWith(stagedPath, { force: true });
        expect(store.getState().customization).toBe(previous);
    });

    it("cleans up a transfer that finishes after cancellation without publishing it", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([installed], []));
        let finish: (size: number) => void;
        transfer.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
        const update = store.run(updateProfile, a.id);
        const [, stagedPath, { signal }] = transfer.mock.calls[0];
        update.cancel();
        expect(signal.aborted).toBe(true);
        expect(fs.rmSync).not.toHaveBeenCalled();
        finish(1024);
        await jest.advanceTimersByTimeAsync(0);
        expect(fs.rmSync).toHaveBeenCalledWith(stagedPath, { force: true });
        expect(verify).not.toHaveBeenCalled();
        expect(store.getState().customization.provision).toEqual([installed]);
    });

    it("discards a late verification result after cancellation without removing the installed file", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([installed], []));
        const finish = delayVerification();
        const update = store.run(updateProfile, a.id);
        await jest.advanceTimersByTimeAsync(0);
        const [fileName, { signal }] = verify.mock.calls[0];
        update.cancel();
        expect(signal.aborted).toBe(true);
        expect(fs.rmSync).not.toHaveBeenCalled();
        finish({ ...installed, fileName, version: 2 });
        await jest.advanceTimersByTimeAsync(0);
        expect(fs.renameSync).not.toHaveBeenCalled();
        expect(fs.rmSync).toHaveBeenCalledWith(transfer.mock.calls[0][1], { force: true });
        expect(store.getState().customization.provision).toEqual([installed]);
    });

    it("prevents a pending read of the previous file from overwriting an in-place update", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([installed], []));
        const finish = delayVerification();
        const read = store.run(fileProvisionning, a.fileName, "add");
        verify.mockResolvedValueOnce({ ...installed, version: 2 });
        await store.run(updateProfile, a.id).toPromise();
        expect(verify.mock.calls[0][1].signal.aborted).toBe(true);
        finish(installed);
        await read.toPromise();
        expect(store.getState().customization.provision).toEqual([{ ...installed, version: 2 }]);
    });

    it("keeps the active profile on failed deletion and tolerates a delayed duplicate unlink", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([installed, b], []));
        store.dispatch(customizationActions.activating.build(a.id));
        const action = customizationActions.deleteProfile.build(a.fileName);
        jest.mocked(fs.unlinkSync).mockImplementationOnce(() => { throw new Error("Permission denied"); });
        await store.run(deleteProfile, action).toPromise();
        expect(store.getState().customization).toMatchObject({ provision: [installed, b], activate: { id: a.id } });
        await store.run(deleteProfile, action).toPromise();
        const removed = store.getState().customization;
        expect(removed).toMatchObject({ provision: [b], activate: { id: "" } });
        await store.run(fileProvisionning, a.fileName, "unlink").toPromise();
        expect(store.getState().customization).toBe(removed);
    });
});

describe("profile acquisition deadlines", () => {
    const url = "https://example.org/profile.thorium";
    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        transfer.mockResolvedValue(1024);
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it("retains a fast watcher result and activates the installed version for an older import", async () => {
        const store = profileStore();
        const latest = { ...a, version: 2 };
        transfer.mockImplementationOnce(async () => {
            const { fileName } = store.getState().customization.lock.lockInfo;
            store.dispatch(customizationActions.provisioning.build([b], []));
            store.dispatch(customizationActions.provisioning.build([latest, b], [{ ...a, fileName }]));
            return 1024;
        });
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(a.fileName));
        await jest.advanceTimersByTimeAsync(0);
        expect(acquire.isRunning()).toBe(false);
        expect(verify).not.toHaveBeenCalled();
        expect(store.getState()).toMatchObject({
            toast: "", customization: { provision: [latest, b], activate: { id: latest.id } },
        });
    });

    it("keeps a progressing watcher alive past the old deadline without starting a second verification", async () => {
        const store = profileStore();
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(a.fileName));
        await jest.advanceTimersByTimeAsync(100);
        const { fileName } = store.getState().customization.lock.lockInfo;
        const finish = delayVerification();
        const watcher = store.run(fileProvisionning, fileName, "add");
        await jest.advanceTimersByTimeAsync(25_000);
        verify.mock.calls[0][1].onProgress();
        await jest.advanceTimersByTimeAsync(25_000);
        expect(verify).toHaveBeenCalledTimes(1);
        expect(store.getState().customization.lock.state).toBe("PROVISIONING");
        finish({ ...a, fileName });
        await Promise.all([watcher.toPromise(), acquire.toPromise()]);
        expect(store.getState()).toMatchObject({
            toast: "", customization: { provision: [{ fileName }], activate: { id: a.id }, lock: { state: "ACTIVATING" } },
        });
        expect(jest.getTimerCount()).toBe(0);
    });

    it("starts the watcher wait after a slow download and gives fallback verification a fresh deadline", async () => {
        const store = profileStore();
        let downloaded: (size: number) => void;
        transfer.mockReturnValueOnce(new Promise((resolve) => { downloaded = resolve; }));
        const finish = delayVerification();
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(url));
        await jest.advanceTimersByTimeAsync(25_000);
        transfer.mock.calls[0][2].onProgress();
        await jest.advanceTimersByTimeAsync(20_000);
        expect(store.getState().customization.lock.state).toBe("DOWNLOAD");
        downloaded(2048);
        await jest.advanceTimersByTimeAsync(9_999);
        expect(verify).not.toHaveBeenCalled();
        expect(store.getState().customization.lock.state).toBe("PROVISIONING");
        await jest.advanceTimersByTimeAsync(25_001);
        expect(verify).toHaveBeenCalledTimes(1);
        const [fileName, { signal }] = verify.mock.calls[0];
        await store.run(fileProvisionning, fileName, "add").toPromise();
        expect(verify).toHaveBeenCalledTimes(1);
        expect(signal.aborted).toBe(false);
        finish({ ...a, fileName });
        await acquire.toPromise();
        expect(store.getState()).toMatchObject({ toast: "", customization: { activate: { id: a.id } } });
    });

    it("aborts stalled transfers without starting verification or changing a later acquisition", async () => {
        const store = profileStore();
        let downloaded: (size: number) => void;
        transfer.mockReturnValueOnce(new Promise((resolve) => { downloaded = resolve; }));
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(url));
        await jest.advanceTimersByTimeAsync(30_000);
        await acquire.toPromise();
        expect(transfer.mock.calls[0][2].signal.aborted).toBe(true);
        expect(store.getState()).toMatchObject({
            toast: "message.notifications.profileTimeout", customization: { lock: { state: "IDLE" } },
        });
        store.dispatch(customizationActions.lock.build("COPY", { uuid: "another" }));
        downloaded(1024);
        await jest.advanceTimersByTimeAsync(10_000);
        expect(verify).not.toHaveBeenCalled();
        expect(store.getState().customization.lock.state).toBe("COPY");
    });

    it("releases the lock immediately when the watcher removes a file during fallback verification", async () => {
        const store = profileStore();
        const finish = delayVerification();
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(a.fileName));
        await jest.advanceTimersByTimeAsync(10_000);
        const [fileName, { signal }] = verify.mock.calls[0];
        await store.run(fileProvisionning, fileName, "unlink").toPromise();
        expect(acquire.isRunning()).toBe(false);
        expect(signal.aborted).toBe(true);
        finish({ ...a, fileName });
        await jest.advanceTimersByTimeAsync(0);
        expect(store.getState()).toMatchObject({
            toast: "message.notifications.profileProvisionFailed",
            customization: { lock: { state: "IDLE" }, provision: [], activate: { id: "" } },
        });
        expect(jest.getTimerCount()).toBe(0);
    });

    it("does not activate a late result or clear a different import's lock", async () => {
        const store = profileStore();
        const finish = delayVerification();
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(url));
        await jest.advanceTimersByTimeAsync(10_000);
        store.dispatch(customizationActions.lock.build("COPY", { uuid: "another" }));
        finish({ ...a, fileName: verify.mock.calls[0][0] });
        await acquire.toPromise();
        expect(store.getState()).toMatchObject({
            toast: "", customization: { lock: { state: "COPY", lockInfo: { uuid: "another" } }, activate: { id: "" } },
        });
    });

    it.each(["inactivity", "maximum duration"])("aborts verification on %s and ignores late completion", async (limit) => {
        const store = profileStore();
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(a.fileName));
        await jest.advanceTimersByTimeAsync(0);
        const { fileName } = store.getState().customization.lock.lockInfo;
        const finish = delayVerification();
        const watcher = store.run(fileProvisionning, fileName);
        const { signal, onProgress } = verify.mock.calls[0][1];
        if (limit === "maximum duration") {
            for (let seconds = 20; seconds < 600; seconds += 20) {
                await jest.advanceTimersByTimeAsync(20_000);
                onProgress();
            }
            expect(acquire.isRunning()).toBe(true);
            await jest.advanceTimersByTimeAsync(20_000);
        } else {
            await jest.advanceTimersByTimeAsync(30_000);
        }
        await Promise.all([watcher.toPromise(), acquire.toPromise()]);
        expect(signal.aborted).toBe(true);
        finish({ ...a, fileName });
        await jest.advanceTimersByTimeAsync(0);
        expect(store.getState()).toMatchObject({
            toast: "message.notifications.profileTimeout",
            customization: { provision: [], activate: { id: "" }, lock: { state: "IDLE" } },
        });
        expect(jest.getTimerCount()).toBe(0);
    });
});
