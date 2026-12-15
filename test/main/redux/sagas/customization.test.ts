import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as path from "node:path";
import { applyMiddleware, combineReducers, createStore, type UnknownAction } from "redux";
import createSagaMiddleware from "redux-saga";
import { customizationActions, toastActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageActivatingLockReducer } from "readium-desktop/common/redux/reducers/customization/lock";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import { customizationPackageUpdatesReducer } from "readium-desktop/common/redux/reducers/customization/updates";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import {
    customizationPackageProvisioning, customizationPackageProvisioningFromFolder, isProfileFileCurrent,
} from "readium-desktop/main/customization/provisioning";
import { ProfileNetworkError, ProfileTimeoutError, type ProfileTransferResult, transferProfile } from "readium-desktop/main/customization/transfer";
import { SHUTDOWN } from "readium-desktop/main/redux/actions/app";
import {
    acquireProvisionsActivates, deleteProfile, fileProvisionning, reconcileProfiles, saga, sagaCustomizationProfileProvisioning, updateProfile,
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
jest.mock("readium-desktop/main/redux/sagas/opdsAuthentication", () => ({ watchProfileCatalogAuthentication: jest.fn() }));
jest.mock("readium-desktop/main/tools/error", () => ({}));
jest.mock("../../../../src/main/di", () => ({}));
jest.mock("@r2-lcp-js/serializable", () => ({}));
jest.mock("@r2-opds-js/opds/opds2/opds2-publication", () => ({}));
jest.mock("readium-desktop/common/constant", () => ({ USER_DATA_FOLDER: "test" }));
jest.mock("node:fs", () => ({
    ...jest.requireActual<typeof import("node:fs")>("node:fs"),
    existsSync: jest.fn(() => false), lstatSync: jest.fn(),
    mkdirSync: jest.fn(), renameSync: jest.fn(), rmSync: jest.fn(), unlinkSync: jest.fn(),
}));
jest.mock("readium-desktop/main/customization/provisioning", () => ({
    ...jest.requireActual<typeof import("readium-desktop/main/customization/provisioning")>(
        "readium-desktop/main/customization/provisioning",
    ),
    customizationPackageProvisioning: jest.fn(),
    customizationPackageProvisioningFromFolder: jest.fn(),
    isProfileDirectory: jest.fn(() => true),
    refreshProfileFileRevision: jest.fn(() => true),
    isProfileFileCurrent: jest.fn(() => true),
    isProfileScanCurrent: jest.fn(() => true),
}));

const verify = jest.mocked(customizationPackageProvisioning);
const scan = jest.mocked(customizationPackageProvisioningFromFolder);
const transfer = jest.mocked(transferProfile);
const downloadedProfile = { status: "downloaded", size: 1024 } as const;
scan.mockImplementation(async (_dir, known) => [known ?? [], []]);
const a: ICustomizationProfileProvisioned = {
    revision: "v1", presentation: JSON.parse(fs.readFileSync("test/customization/profile/troublion/manifest.json", "utf8")),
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
            updates: customizationPackageUpdatesReducer,
        }),
    }), applyMiddleware(middleware));
    return { ...store, run: middleware.run };
}

function delayVerification() {
    let finish: (profile: ICustomizationProfileProvisioned) => void;
    verify.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    return finish;
}

function locked(code: string): never {
    throw Object.assign(new Error("File is locked"), { code });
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
        const rejected = { fileName: a.fileName, error: true, message: "Invalid signature" } as const;
        verify.mockResolvedValueOnce(rejected);
        for (let i = 0; i < 4; i++) scan.mockResolvedValueOnce([[b], [rejected]]);
        jest.useFakeTimers();
        try {
            const task = store.run(fileProvisionning, a.fileName);
            await jest.advanceTimersByTimeAsync(6999);
            expect(scan).toHaveBeenCalledTimes(3);
            expect(store.getState().customization).toMatchObject({ provision: [a, b], activate: { id: initial } });
            store.dispatch(customizationActions.activating.build(selected));
            await jest.advanceTimersByTimeAsync(1);
            await task.toPromise();
            expect(scan).toHaveBeenCalledTimes(4);
            expect(store.getState().customization).toMatchObject({ provision: [b], activate: { id: expected } });
        } finally {
            jest.useRealTimers();
        }
    });

    it.each(["replacement", "removal"])("ignores an older verification after a %s of the same file", async (event) => {
        const store = profileStore();
        const newer = { ...a, version: 2 };
        const removed = event === "removal";
        store.dispatch(customizationActions.provisioning.build([a], []));
        store.dispatch(customizationActions.activating.build(a.id));
        const finish = delayVerification();
        const slow = store.run(fileProvisionning, a.fileName);
        if (removed) scan.mockResolvedValueOnce([[], []]);
        else verify.mockResolvedValueOnce(newer);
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

    it("releases a vanished import awaiting renderer acknowledgement without unlocking a subsequent import", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([a, b], []));
        store.dispatch(customizationActions.lock.build("ACTIVATING", { id: a.id, uuid: "first" }));
        store.dispatch(customizationActions.activating.build(a.id));
        scan.mockResolvedValueOnce([[b], []]);
        await store.run(fileProvisionning, a.fileName, "unlink").toPromise();
        expect(store.getState().customization).toMatchObject({ activate: { id: "" }, lock: { state: "IDLE" } });

        const next = customizationActions.lock.build("ACTIVATING", { id: b.id, uuid: "second" });
        store.dispatch(next);
        store.dispatch(customizationActions.lock.releaseActivation("first"));
        expect(store.getState().customization.lock).toEqual(next.payload);
    });

    it("retries a stale folder scan instead of overwriting a concurrent installation", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([a], []));
        let finish: () => void;
        scan.mockImplementationOnce(() => new Promise((resolve) => {
            finish = () => resolve([[a], []]);
        }));
        const scanning = store.run(reconcileProfiles);
        const updated = { ...a, version: 2 };
        store.dispatch(customizationActions.provisioning.build([updated, b], []));
        store.dispatch(customizationActions.activating.build(b.id));
        finish();
        await scanning.toPromise();
        expect(scan).toHaveBeenCalledTimes(2);
        expect(store.getState().customization).toMatchObject({ provision: [updated, b], activate: { id: b.id } });
    });

    it("keeps a timed-out profile without blocking unrelated additions or their subsequent removal", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([a], []));
        store.dispatch(customizationActions.activating.build(a.id));
        const timeout = { fileName: a.fileName, error: true, timedOut: true, message: "timeout" };
        scan.mockResolvedValueOnce([[b], [timeout]]).mockResolvedValueOnce([[], [timeout]]);
        await store.run(reconcileProfiles).toPromise();
        expect(store.getState().customization).toMatchObject({ provision: [a, b], activate: { id: a.id } });
        await store.run(reconcileProfiles).toPromise();
        expect(store.getState().customization).toMatchObject({ provision: [a], activate: { id: a.id } });
        expect(scan).toHaveBeenCalledTimes(2);
    });

    it("accepts an updated archive beside an unreadable sibling differing only in case", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([a], []));
        store.dispatch(customizationActions.activating.build(a.id));
        const updated = { ...a, version: 2, revision: "v2" };
        const sibling = { fileName: "A.thorium", error: true, message: "EACCES" };
        scan.mockResolvedValueOnce([[updated], [sibling]]);
        jest.mocked(fs.existsSync).mockReturnValue(true);
        jest.mocked(isProfileFileCurrent).mockImplementation((profile) => profile === updated);
        try {
            await store.run(reconcileProfiles).toPromise();
            expect(store.getState().customization).toMatchObject({ provision: [updated], activate: { id: a.id } });
        } finally {
            jest.mocked(fs.existsSync).mockReturnValue(false);
            jest.mocked(isProfileFileCurrent).mockReturnValue(true);
        }
    });

    it("gives a second partial copy its own grace period when the first copy finishes on its last retry", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([a, b], []));
        store.dispatch(customizationActions.activating.build(b.id));
        const updatedA = { ...a, version: 2, revision: "v2" };
        const updatedB = { ...b, version: 2, revision: "v2" };
        const partialA = { fileName: a.fileName, error: true, message: "Incomplete archive" };
        const partialB = { ...partialA, fileName: b.fileName };
        for (let i = 0; i < 3; i++) scan.mockResolvedValueOnce([[b], [partialA]]);
        scan.mockResolvedValueOnce([[updatedA], [partialB]]);
        jest.useFakeTimers();
        try {
            const task = store.run(reconcileProfiles);
            await jest.advanceTimersByTimeAsync(7000);
            expect(scan).toHaveBeenCalledTimes(4);
            expect(store.getState().customization).toMatchObject({ provision: [updatedA, b], activate: { id: b.id } });
            scan.mockResolvedValueOnce([[updatedA, updatedB], []]);
            await jest.advanceTimersByTimeAsync(1000);
            expect(scan).toHaveBeenCalledTimes(5);
            await task.toPromise();
            expect(store.getState().customization).toMatchObject({ provision: [updatedA, updatedB], activate: { id: b.id } });
        } finally {
            jest.useRealTimers();
        }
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
    const { activating, checkUpdate, provisioning, requestActivation } = customizationActions;
    const manual = checkUpdate.build(a.id, installed.revision);
    const interval = 10 * 60_000;
    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        transfer.mockReset().mockResolvedValue(downloadedProfile);
    });
    afterEach(() => {
        jest.useRealTimers();
        jest.mocked(fs.renameSync).mockReset();
        jest.mocked(fs.unlinkSync).mockReset();
    });

    it("retries an offline startup once, preserves the deadline across unrelated changes and stops after another failure", async () => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed], []));
        store.dispatch(activating.build(a.id));
        store.run(saga);
        transfer.mockRejectedValueOnce(new ProfileNetworkError("offline")).mockRejectedValueOnce(new ProfileTimeoutError());
        store.dispatch(requestActivation.build(a.id, true));
        await jest.advanceTimersByTimeAsync(0);
        const [first] = store.getState().customization.updates;
        expect(first).toMatchObject({
            status: "completed", outcome: "unavailable", lastChecked: Date.now(), nextRetry: Date.now() + interval,
        });
        await jest.advanceTimersByTimeAsync(interval - 1);
        store.dispatch(provisioning.build([b, installed], []));
        store.dispatch(requestActivation.build(a.id, true));
        expect(transfer).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(transfer).toHaveBeenCalledTimes(2);
        const [second] = store.getState().customization.updates;
        expect(second.requestId).not.toBe(first.requestId);
        expect(second.outcome).toBe("timeout");
        expect(second.nextRetry).toBeUndefined();
        expect(store.getState().toast).toBe("");
        await jest.advanceTimersByTimeAsync(3 * interval);
        expect(transfer).toHaveBeenCalledTimes(2);
        expect(jest.getTimerCount()).toBe(0);
    });

    it("recovers after a timed-out activation, merging a manual check into the retry without reactivating", async () => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed], []));
        store.run(saga);
        let finish: (result: ProfileTransferResult) => void;
        transfer.mockRejectedValueOnce(new ProfileTimeoutError()).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
        store.dispatch(activating.build(a.id));
        const selection = store.getState().customization.activate;
        await jest.advanceTimersByTimeAsync(interval);
        const [retry] = store.getState().customization.updates;
        expect(retry.status).toBe("checking");
        store.dispatch(manual);
        store.dispatch(manual);
        expect(transfer).toHaveBeenCalledTimes(2);
        verify.mockResolvedValueOnce({ ...installed, version: 2, revision: "v2" });
        finish(downloadedProfile);
        await jest.advanceTimersByTimeAsync(0);
        expect(store.getState().customization.activate).toBe(selection);
        expect(store.getState().customization.updates).toMatchObject([{
            id: a.id, requestId: retry.requestId, revision: "v2", outcome: "updated", status: "completed",
        }]);
        expect(jest.getTimerCount()).toBe(0);
    });

    it.each(["manual", "switch", "replacement", "deletion", "shutdown"])("cancels the scheduled retry on %s", async (event) => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed, b], []));
        store.run(saga);
        transfer.mockRejectedValueOnce(new ProfileNetworkError()).mockResolvedValueOnce({ status: "unchanged" });
        store.dispatch(activating.build(a.id));
        await jest.advanceTimersByTimeAsync(interval / 2);
        expect(store.getState().customization.updates[0].nextRetry).toBeDefined();
        switch (event) {
            case "manual":
                store.dispatch(manual);
                break;
            case "switch":
                store.dispatch(activating.build(b.id));
                break;
            case "replacement":
                store.dispatch(provisioning.build([{ ...installed, revision: "v2" }, b], []));
                store.dispatch(manual); // Old Settings row.
                break;
            case "deletion":
                store.dispatch(customizationActions.deleteProfile.build(installed.fileName));
                break;
            case "shutdown":
                store.dispatch({ type: SHUTDOWN });
                break;
        }
        await jest.advanceTimersByTimeAsync(0);
        expect(jest.getTimerCount()).toBe(0);
        if (event !== "shutdown") expect(store.getState().customization.updates[0]?.nextRetry).toBeUndefined();
        await jest.advanceTimersByTimeAsync(interval);
        expect(transfer).toHaveBeenCalledTimes(event === "manual" ? 2 : 1);
    });

    it("checks an inactive profile without selecting it, retries only transient active failures and aborts on shutdown", async () => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed, b], []));
        store.dispatch(activating.build(b.id));
        store.run(saga);
        transfer.mockRejectedValueOnce(new ProfileNetworkError()).mockRejectedValueOnce(new Error("HTTP 404"));
        store.dispatch(checkUpdate.build(b.id, b.revision));
        store.dispatch(manual);
        await jest.advanceTimersByTimeAsync(interval);
        expect(store.getState().customization.activate.id).toBe(b.id);
        expect(transfer).toHaveBeenCalledTimes(1);
        store.dispatch(activating.build(a.id));
        await jest.advanceTimersByTimeAsync(interval);
        expect(transfer).toHaveBeenCalledTimes(2);
        transfer.mockImplementationOnce(() => new Promise(() => undefined));
        store.dispatch(manual);
        const signal = transfer.mock.calls[2][2].signal;
        store.dispatch({ type: SHUTDOWN });
        expect(signal.aborted).toBe(true);
        expect(jest.getTimerCount()).toBe(0);
        expect(store.getState().customization.updates).toEqual([]);
    });

    it("keeps checking after filesystem errors and avoids retrying a stalled local verification", async () => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed], []));
        store.dispatch(activating.build(a.id));
        store.run(saga);
        jest.mocked(isProfileFileCurrent).mockImplementationOnce(() => { throw new Error("Permission denied"); });
        transfer.mockResolvedValueOnce({ status: "unchanged" });
        store.dispatch(manual);
        await jest.advanceTimersByTimeAsync(0);
        expect(store.getState().customization.updates[0]).toMatchObject({ status: "completed", outcome: "unavailable" });
        expect(jest.getTimerCount()).toBe(0);

        const finish = delayVerification();
        store.dispatch(manual);
        await jest.advanceTimersByTimeAsync(30_000);
        expect(verify.mock.calls[0][1].signal.aborted).toBe(true);
        expect(store.getState().customization.updates[0].outcome).toBe("timeout");
        expect(jest.getTimerCount()).toBe(0);
        finish({ ...installed, version: 3 });
        await jest.advanceTimersByTimeAsync(interval);
        expect(transfer).toHaveBeenCalledTimes(2);
        expect(fs.renameSync).not.toHaveBeenCalled();

        transfer.mockResolvedValueOnce({ status: "unchanged" });
        store.dispatch(manual);
        await jest.advanceTimersByTimeAsync(0);
        expect(store.getState().customization.updates[0].outcome).toBe("unchanged");
    });

    it("checks the live lock on startup and isolates stale responses from a replacement's in-flight status", async () => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed], []));
        store.dispatch(activating.build(a.id));
        store.run(saga);
        store.dispatch(customizationActions.lock.build("COPY", { uuid: "pending" }));
        store.dispatch(requestActivation.build(a.id, true));
        expect(transfer).not.toHaveBeenCalled();
        store.dispatch(customizationActions.lock.build("IDLE"));
        let rejectOld: (error: Error) => void;
        let finish: (result: ProfileTransferResult) => void;
        transfer.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectOld = reject; }))
            .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
        store.dispatch(requestActivation.build(a.id, true));
        store.dispatch(manual);
        expect(transfer).toHaveBeenCalledTimes(1);
        store.dispatch(provisioning.build([{ ...installed, revision: "v2" }], []));
        store.dispatch(checkUpdate.build(a.id, "v2"));
        const pending = store.getState().customization.updates[0];
        expect(pending).toMatchObject({ status: "checking", revision: "v2" });
        rejectOld(new ProfileNetworkError());
        await jest.advanceTimersByTimeAsync(0);
        expect(store.getState().customization.updates[0]).toBe(pending);
        finish({ status: "unchanged" });
        await jest.advanceTimersByTimeAsync(interval);
        expect(store.getState().customization.updates[0]).toMatchObject({ outcome: "unchanged", requestId: pending.requestId });
        expect(transfer).toHaveBeenCalledTimes(2);
    });

    it("rejects requests sent before the library received an import lock and never replays stale startup selections", async () => {
        const store = profileStore();
        const { activating, lock, requestActivation, provisioning } = customizationActions;
        store.dispatch(provisioning.build([installed, b], []));
        store.dispatch(activating.build(b.id));
        store.run(saga);
        const request = requestActivation.build(a.id);
        store.dispatch(lock.build("DOWNLOAD", { uuid: "pending" }));
        store.dispatch(request);
        store.dispatch(requestActivation.build(""));
        expect(store.getState()).toMatchObject({
            toast: "message.notifications.profileBusy",
            customization: { activate: { id: b.id }, lock: { state: "DOWNLOAD" } },
        });
        store.dispatch(lock.build("IDLE"));
        store.dispatch(requestActivation.build(a.id, true));
        expect(store.getState().customization.activate.id).toBe(b.id);
        expect(transfer).not.toHaveBeenCalled();
        store.dispatch(requestActivation.build("removed"));
        expect(store.getState()).toMatchObject({
            toast: "message.notifications.profileActivationFailed", customization: { activate: { id: b.id } },
        });

        transfer.mockResolvedValue({ status: "unchanged" });
        store.dispatch(request);
        expect(store.getState().customization.activate.id).toBe(a.id);
        expect(transfer).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(10 * 60_000);
        store.dispatch(requestActivation.build(a.id, true));
        expect(transfer).toHaveBeenCalledTimes(2);
        store.dispatch(requestActivation.build(""));
        expect(store.getState().customization.activate.id).toBe("");
        await jest.advanceTimersByTimeAsync(10 * 60_000);
    });

    it("throttles activations independently and clears the cooldown on deletion", async () => {
        const store = profileStore();
        const other = { ...b, selfLinkUrl: "https://example.org/b.thorium" };
        store.dispatch(customizationActions.provisioning.build([installed, other], []));
        store.run(saga);
        transfer.mockResolvedValue({ status: "unchanged" });
        for (const id of [a.id, b.id, a.id]) {
            store.dispatch(customizationActions.activating.build(id));
            await jest.advanceTimersByTimeAsync(0);
        }
        expect(transfer.mock.calls.map(([url]) => url)).toEqual([installed.selfLinkUrl, other.selfLinkUrl]);
        store.dispatch(customizationActions.deleteProfile.build(a.fileName));
        await jest.advanceTimersByTimeAsync(0);
        expect(store.getState().customization.provision).toEqual([other]);
        store.dispatch(customizationActions.provisioning.build([installed, other], []));
        store.dispatch(customizationActions.activating.build(a.id));
        store.dispatch(customizationActions.activating.build(b.id));
        await jest.advanceTimersByTimeAsync(10 * 60_000);
        store.dispatch(customizationActions.activating.build(b.id));
        await jest.advanceTimersByTimeAsync(10 * 60_000);
        expect(transfer.mock.calls.map(([url]) => url)).toEqual([
            installed.selfLinkUrl, other.selfLinkUrl, installed.selfLinkUrl, other.selfLinkUrl,
        ]);
        expect(jest.getTimerCount()).toBe(0);
    });

    it("checks a reinstalled profile immediately and keeps its request guarded when the old transfer finishes", async () => {
        const store = profileStore();
        const reinstalled = { ...installed, selfLinkUrl: "https://example.org/reinstalled.thorium" };
        let finishOld: (result: ProfileTransferResult) => void;
        let finishNew: (result: ProfileTransferResult) => void;
        transfer.mockResolvedValue({ status: "unchanged" })
            .mockReturnValueOnce(new Promise((resolve) => { finishOld = resolve; }))
            .mockReturnValueOnce(new Promise((resolve) => { finishNew = resolve; }));
        store.run(saga);
        store.dispatch(customizationActions.provisioning.build([installed], []));
        store.dispatch(customizationActions.activating.build(a.id));
        store.dispatch(customizationActions.deleteProfile.build(a.fileName));
        await jest.advanceTimersByTimeAsync(0);
        expect(store.getState().customization.provision).toEqual([]);
        store.dispatch(customizationActions.provisioning.build([reinstalled], []));
        store.dispatch(customizationActions.activating.build(a.id));
        expect(transfer.mock.calls.map(([url]) => url)).toEqual([installed.selfLinkUrl, reinstalled.selfLinkUrl]);

        verify.mockResolvedValueOnce({ ...installed, version: 3 });
        finishOld(downloadedProfile);
        await jest.advanceTimersByTimeAsync(0);
        expect(fs.renameSync).not.toHaveBeenCalled();
        // A direct check bypasses the activation cooldown but must still share the in-flight guard.
        await store.run(updateProfile, a.id).toPromise();
        expect(transfer).toHaveBeenCalledTimes(2);
        verify.mockResolvedValueOnce({ ...reinstalled, version: 2 });
        finishNew(downloadedProfile);
        await jest.advanceTimersByTimeAsync(10 * 60_000);
        expect(store.getState().customization.provision).toEqual([{ ...reinstalled, version: 2 }]);
        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        expect(jest.getTimerCount()).toBe(0);
    });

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
        expect(store.getState().customization.provision).toBe(previous.provision);
        expect(store.getState().customization.updates).toEqual([]);
    });

    it("cleans up a transfer that finishes after cancellation without publishing it", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([installed], []));
        let finish: (result: ProfileTransferResult) => void;
        transfer.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
        const update = store.run(updateProfile, a.id);
        const [, stagedPath, { signal }] = transfer.mock.calls[0];
        update.cancel();
        expect(signal.aborted).toBe(true);
        expect(fs.rmSync).not.toHaveBeenCalled();
        finish(downloadedProfile);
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

    it("retries locked promotion without another download and merges intervening changes", async () => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed, b], []));
        store.dispatch(activating.build(a.id));
        const updated = { ...installed, version: 2, revision: "v2" };
        const other = { ...b, version: 3, revision: "v3" };
        verify.mockResolvedValueOnce({ ...updated, fileName: "test_update.part" });
        const attempts: number[] = [];
        const started = Date.now();
        jest.mocked(fs.renameSync).mockImplementation(() => {
            const code = ["EBUSY", "EPERM", "EACCES"][attempts.length];
            attempts.push(Date.now() - started);
            if (code) locked(code);
        });
        const update = store.run(updateProfile, a.id);
        await jest.advanceTimersByTimeAsync(99);
        expect(attempts).toEqual([0]);
        expect(store.getState().customization.updates[0].status).toBe("checking");
        store.dispatch(provisioning.build([installed, other], []));
        store.dispatch(activating.build(b.id));
        await jest.advanceTimersByTimeAsync(1201);
        await expect(update.toPromise()).resolves.toBe("updated");
        expect(attempts).toEqual([0, 100, 400, 1300]);
        expect(transfer).toHaveBeenCalledTimes(1);
        expect(verify).toHaveBeenCalledTimes(1);
        expect(store.getState().customization).toMatchObject({ provision: [updated, other], activate: { id: b.id } });
        expect(fs.rmSync).not.toHaveBeenCalled();
    });

    it.each(["installation", "staged archive"])("abandons a locked promotion if the %s changed before retry", async (changed) => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed], []));
        const candidate = { ...installed, fileName: "test_update.part", version: 3, revision: "v3" };
        verify.mockResolvedValueOnce(candidate);
        jest.mocked(fs.renameSync).mockImplementationOnce(() => locked("EBUSY"));
        const update = store.run(updateProfile, a.id);
        await jest.advanceTimersByTimeAsync(0);
        expect(fs.renameSync).toHaveBeenCalledTimes(1);
        const replacement = changed === "installation" ? { ...installed, version: 2, revision: "v2" } : installed;
        if (changed === "installation") store.dispatch(provisioning.build([replacement], []));
        else jest.mocked(isProfileFileCurrent).mockImplementation((profile) => profile !== candidate);
        try {
            await jest.advanceTimersByTimeAsync(1300);
            await expect(update.toPromise()).resolves.toBe("superseded");
            expect(fs.renameSync).toHaveBeenCalledTimes(1);
            expect(store.getState().customization.provision[0]).toBe(replacement);
            expect(store.getState().customization.updates).toEqual([]);
        } finally {
            jest.mocked(isProfileFileCurrent).mockReturnValue(true);
        }
    });

    it("rescans after a blocked deletion, removing newly arrived copies and preserving unrelated changes", async () => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed], []));
        store.dispatch(activating.build(a.id));
        jest.mocked(fs.unlinkSync).mockImplementationOnce(() => locked("EPERM"));
        const deletion = store.run(deleteProfile, customizationActions.deleteProfile.build(a.fileName));
        await jest.advanceTimersByTimeAsync(0);
        expect(fs.unlinkSync).toHaveBeenCalledTimes(1);
        const copy = { ...installed, fileName: "late.thorium", version: 0 };
        scan.mockResolvedValueOnce([[installed, b], [copy]]);
        store.dispatch(provisioning.build([installed, b], []));
        store.dispatch(activating.build(b.id));
        await jest.advanceTimersByTimeAsync(1300);
        await deletion.toPromise();
        expect(jest.mocked(fs.unlinkSync).mock.calls.map(([file]) => path.basename(String(file))))
            .toEqual([a.fileName, copy.fileName, a.fileName]);
        expect(store.getState()).toMatchObject({ toast: "", customization: { provision: [b], activate: { id: b.id } } });
    });

    it("refuses to delete an unrelated profile that replaced a locked target during backoff", async () => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed], []));
        jest.mocked(fs.unlinkSync).mockImplementationOnce(() => locked("EACCES"));
        const deletion = store.run(deleteProfile, customizationActions.deleteProfile.build(a.fileName));
        await jest.advanceTimersByTimeAsync(0);
        expect(fs.unlinkSync).toHaveBeenCalledTimes(1);
        const replacement = { ...b, fileName: a.fileName };
        store.dispatch(provisioning.build([replacement], []));
        store.dispatch(activating.build(b.id));
        await jest.advanceTimersByTimeAsync(1300);
        await deletion.toPromise();
        expect(fs.unlinkSync).toHaveBeenCalledTimes(1);
        expect(store.getState()).toMatchObject({
            toast: "message.notifications.profileDeleteFailed", customization: { provision: [replacement], activate: { id: b.id } },
        });
    });

    it("preserves a dangling symlink that replaced a locked archive before deletion retried", async () => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed], []));
        jest.mocked(fs.unlinkSync).mockImplementationOnce(() => locked("EBUSY"));
        const deletion = store.run(deleteProfile, customizationActions.deleteProfile.build(a.fileName));
        await jest.advanceTimersByTimeAsync(0);
        expect(fs.unlinkSync).toHaveBeenCalledTimes(1);
        scan.mockResolvedValueOnce([[], []]).mockResolvedValueOnce([[], []]);
        jest.mocked(isProfileFileCurrent).mockReturnValue(false);
        jest.mocked(fs.lstatSync).mockReturnValue({ isSymbolicLink: () => true } as fs.Stats);
        try {
            await jest.advanceTimersByTimeAsync(1300);
            await deletion.toPromise();
            expect(fs.unlinkSync).toHaveBeenCalledTimes(1);
            expect(store.getState().toast).toBe("message.notifications.profileDeleteFailed");
        } finally {
            jest.mocked(fs.lstatSync).mockReset();
            jest.mocked(isProfileFileCurrent).mockReturnValue(true);
        }
    });

    it.each(["promotion", "deletion"])("bounds %s retries on persistent access errors and keeps the original active", async (operation) => {
        const store = profileStore();
        store.dispatch(provisioning.build([installed], []));
        store.dispatch(activating.build(a.id));
        const deny = () => locked("EACCES");
        if (operation === "promotion") {
            verify.mockResolvedValueOnce({ ...installed, fileName: "test_update.part", version: 2, revision: "v2" });
            jest.mocked(fs.renameSync).mockImplementation(deny);
        } else {
            jest.mocked(fs.unlinkSync).mockImplementation(deny);
        }
        const task = operation === "promotion" ? store.run(updateProfile, a.id) :
            store.run(deleteProfile, customizationActions.deleteProfile.build(a.fileName));
        await jest.advanceTimersByTimeAsync(5000);
        expect(task.isRunning()).toBe(false);
        await task.toPromise();
        expect(operation === "promotion" ? fs.renameSync : fs.unlinkSync).toHaveBeenCalledTimes(4);
        expect(store.getState().customization).toMatchObject({ provision: [installed], activate: { id: a.id } });
        if (operation === "promotion") {
            expect(fs.rmSync).toHaveBeenCalledWith(transfer.mock.calls[0][1], { force: true });
            expect(store.getState().customization.updates).toMatchObject([{ outcome: "unavailable", nextRetry: undefined }]);
        } else {
            expect(store.getState().toast).toBe("message.notifications.profileDeleteFailed");
        }
    });

    it("keeps the active profile on failed deletion and tolerates a delayed duplicate unlink", async () => {
        const store = profileStore();
        store.dispatch(customizationActions.provisioning.build([installed, b], []));
        store.dispatch(customizationActions.activating.build(a.id));
        const action = customizationActions.deleteProfile.build(a.fileName);
        jest.mocked(fs.unlinkSync).mockImplementationOnce(() => { throw new Error("Permission denied"); });
        await store.run(deleteProfile, action).toPromise();
        expect(store.getState().toast).toBe("message.notifications.profileDeleteFailed");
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
        transfer.mockResolvedValue(downloadedProfile);
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    it("activates the installed version after an older import, keeping unrelated changes", async () => {
        const store = profileStore();
        const latest = { ...a, version: 2 };
        transfer.mockImplementationOnce(async () => {
            store.dispatch(customizationActions.provisioning.build([latest, b], []));
            return downloadedProfile;
        });
        verify.mockResolvedValueOnce(a);
        await store.run(acquireProvisionsActivates, customizationActions.acquire.build(a.fileName)).toPromise();
        expect(fs.renameSync).not.toHaveBeenCalled();
        expect(store.getState()).toMatchObject({
            toast: "message.notifications.profileOlderVersion", customization: { provision: [latest, b], activate: { id: latest.id } },
        });
    });

    it("activates a verified import while unrelated archives are still being scanned", async () => {
        const store = profileStore();
        let finish: () => void;
        scan.mockImplementationOnce((_folder, known) => new Promise((resolve) => {
            finish = () => resolve([[...known, b], []]);
        }));
        verify.mockResolvedValueOnce({ ...a });
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(url));
        await jest.advanceTimersByTimeAsync(0);
        expect(scan).toHaveBeenCalledTimes(1);
        expect(store.getState().customization).toMatchObject({ activate: { id: a.id }, lock: { state: "ACTIVATING" } });
        finish();
        await jest.advanceTimersByTimeAsync(0);
        await acquire.toPromise();
        expect(store.getState().customization).toMatchObject({ activate: { id: a.id }, provision: [{ id: a.id }, b] });
    });

    it("gives verification its own deadline after a slow transfer and accepts ongoing progress", async () => {
        const store = profileStore();
        let downloaded: (result: ProfileTransferResult) => void;
        transfer.mockReturnValueOnce(new Promise((resolve) => { downloaded = resolve; }));
        const finish = delayVerification();
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(url));
        await jest.advanceTimersByTimeAsync(25_000);
        transfer.mock.calls[0][2].onProgress();
        await jest.advanceTimersByTimeAsync(20_000);
        expect(store.getState().customization.lock.state).toBe("DOWNLOAD");
        downloaded({ status: "downloaded", size: 2048 });
        await jest.advanceTimersByTimeAsync(25_000);
        expect(store.getState().customization.lock.state).toBe("PROVISIONING");
        const [fileName, { signal, onProgress }] = verify.mock.calls[0];
        onProgress();
        await jest.advanceTimersByTimeAsync(25_000);
        expect(signal.aborted).toBe(false);
        finish({ ...a, fileName });
        await acquire.toPromise();
        expect(store.getState()).toMatchObject({
            toast: "", customization: { activate: { id: a.id }, lock: { state: "ACTIVATING", lockInfo: { fileSize: 2048 } } },
        });
        expect(jest.getTimerCount()).toBe(0);
    });

    it("aborts stalled transfers without starting verification or changing a later acquisition", async () => {
        const store = profileStore();
        let downloaded: (result: ProfileTransferResult) => void;
        transfer.mockReturnValueOnce(new Promise((resolve) => { downloaded = resolve; }));
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(url));
        await jest.advanceTimersByTimeAsync(30_000);
        await acquire.toPromise();
        expect(transfer.mock.calls[0][2].signal.aborted).toBe(true);
        expect(store.getState()).toMatchObject({
            toast: "message.notifications.profileTimeout", customization: { lock: { state: "IDLE" } },
        });
        store.dispatch(customizationActions.lock.build("COPY", { uuid: "another" }));
        downloaded(downloadedProfile);
        await jest.advanceTimersByTimeAsync(10_000);
        expect(verify).not.toHaveBeenCalled();
        expect(store.getState().customization.lock.state).toBe("COPY");
    });

    it("rejects a failed staged verification and releases the activation lock", async () => {
        const store = profileStore();
        verify.mockResolvedValueOnce({ fileName: "import.part", error: true, message: "Invalid signature" });
        await store.run(acquireProvisionsActivates, customizationActions.acquire.build(a.fileName)).toPromise();
        expect(fs.renameSync).not.toHaveBeenCalled();
        expect(store.getState()).toMatchObject({
            toast: "message.notifications.profileProvisionFailed",
            customization: { lock: { state: "IDLE" }, provision: [], activate: { id: "" } },
        });
        expect(jest.getTimerCount()).toBe(0);
    });

    it.each(["verification", "promotion"])("abandons %s without clearing a different import's lock", async (stage) => {
        const store = profileStore();
        const finish = delayVerification();
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(url));
        await jest.advanceTimersByTimeAsync(10_000);
        const result = { ...a, fileName: verify.mock.calls[0][0] };
        if (stage === "promotion") {
            jest.mocked(fs.renameSync).mockImplementationOnce(() => locked("EBUSY"));
            finish(result);
            await jest.advanceTimersByTimeAsync(0);
            expect(fs.renameSync).toHaveBeenCalledTimes(1);
        }
        store.dispatch(customizationActions.lock.build("COPY", { uuid: "another" }));
        if (stage === "verification") finish(result);
        await jest.advanceTimersByTimeAsync(1300);
        await acquire.toPromise();
        expect(fs.renameSync).toHaveBeenCalledTimes(stage === "promotion" ? 1 : 0);
        expect(fs.rmSync).toHaveBeenCalledWith(transfer.mock.calls[0][1], { force: true });
        expect(store.getState()).toMatchObject({
            toast: "", customization: { lock: { state: "COPY", lockInfo: { uuid: "another" } }, activate: { id: "" }, provision: [] },
        });
    });

    it.each(["inactivity", "maximum duration"])("aborts verification on %s and ignores late completion", async (limit) => {
        const store = profileStore();
        const finish = delayVerification();
        const acquire = store.run(acquireProvisionsActivates, customizationActions.acquire.build(a.fileName));
        await jest.advanceTimersByTimeAsync(0);
        const { fileName } = store.getState().customization.lock.lockInfo;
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
        await acquire.toPromise();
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
