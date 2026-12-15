import { afterEach, beforeEach, expect, it, jest } from "@jest/globals";
import { applyMiddleware, combineReducers, createStore } from "redux";
import createSagaMiddleware from "redux-saga";
import { all as allTyped, put as putTyped } from "typed-redux-saga/macro";
import { customizationActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageActivatingLockReducer } from "readium-desktop/common/redux/reducers/customization/lock";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import { customizationPackageUpdatesReducer } from "readium-desktop/common/redux/reducers/customization/updates";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import { customizationPackageProvisioning } from "readium-desktop/main/customization/provisioning";
import { ProfileNetworkError, type ProfileTransferResult, transferProfile } from "readium-desktop/main/customization/transfer";
import { SHUTDOWN } from "readium-desktop/main/redux/actions/app";
import { saga } from "readium-desktop/main/redux/sagas/customization";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("nanoid", () => ({ nanoid: () => "coordinator" }));
jest.mock("node:fs", () => ({ ...jest.requireActual<typeof import("node:fs")>("node:fs"), rmSync: jest.fn() }));
jest.mock("readium-desktop/common/services/translator", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/opdsAuthentication", () => ({ watchProfileCatalogAuthentication: jest.fn() }));
jest.mock("readium-desktop/main/tools/error", () => ({}));
jest.mock("readium-desktop/main/customization/provisioning", () => ({
    customizationWellKnownFolder: "profiles",
    PROFILE_STAGE_LIMIT_MS: 600_000,
    isProfileFileCurrent: () => true,
    isProfileDirectory: () => true,
    customizationPackageProvisioning: jest.fn(),
    compareProfileVersion: () => "identical",
}));
jest.mock("readium-desktop/main/customization/transfer", () => ({
    transferProfile: jest.fn(),
    ProfileNetworkError: class extends Error {},
    ProfileTimeoutError: class extends Error {},
}));

const transfer = jest.mocked(transferProfile);
const { activating, checkUpdate, provisioning, requestActivation } = customizationActions;
const interval = 10 * 60_000;
const id = "urn:publisher";
const revision = "a".repeat(64);
const freshTag = "\"fresh\"";
const manual = checkUpdate.build(id, revision);
const startup = requestActivation.build(id, true);

function setup() {
    const installed: ICustomizationProfileProvisioned = {
        id, revision, version: 1, title: "Books", fileName: "books.thorium", description: "",
        selfLinkUrl: "https://example.org/books.thorium", opdsPublicationView: [],
        presentation: { images: [], links: [], theme: undefined },
    };
    const other = { ...installed, id: "urn:other", fileName: "other.thorium" };
    jest.mocked(customizationPackageProvisioning).mockImplementation(async (fileName) => ({ ...installed, fileName }));
    const middleware = createSagaMiddleware();
    const store = createStore(combineReducers({ customization: combineReducers({
        activate: customizationPackageActivatingReducer,
        lock: customizationPackageActivatingLockReducer,
        provision: customizationPackageProvisioningReducer,
        updates: customizationPackageUpdatesReducer,
    }) }), applyMiddleware(middleware));
    store.dispatch(provisioning.build([installed], []));
    store.dispatch(activating.build(id));
    middleware.run(saga);
    return { ...store, installed, other, run: middleware.run, updates: () => store.getState().customization.updates };
}

beforeEach(() => {
    jest.useFakeTimers();
    transfer.mockReset().mockResolvedValue({ status: "downloaded", size: 42, validators: { etag: freshTag } });
});

afterEach(() => jest.useRealTimers());

it.each(["startup", "manual"])("coalesces a queued %s check and manual check before the checking status is reduced", async (trigger) => {
    const { run, updates, dispatch } = setup();
    // Both triggers enter the saga queue before either worker's status put can run.
    await run(function* () {
        yield* allTyped([putTyped(trigger === "startup" ? startup : manual), putTyped(manual)]);
    }).toPromise();
    await jest.advanceTimersByTimeAsync(0);
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(updates()).toMatchObject([{ id, status: "completed", outcome: "unchanged" }]);
    dispatch({ type: SHUTDOWN });
});

it("discards a queued check if an identical replacement arrives before progress is published", async () => {
    const { run, installed, updates, dispatch } = setup();
    await run(function* () {
        yield* allTyped([putTyped(manual), putTyped(provisioning.build([{ ...installed }], []))]);
    }).toPromise();
    expect(transfer).not.toHaveBeenCalled();
    expect(updates()).toEqual([]);
    dispatch(manual);
    expect(transfer).toHaveBeenCalledTimes(1);
    dispatch({ type: SHUTDOWN });
});

it("starts only the new endpoint when checks for two revisions straddle a queued replacement", async () => {
    const { run, installed, updates, dispatch } = setup();
    const replacement = { ...installed, revision: "b".repeat(64), selfLinkUrl: "https://example.org/next.thorium" };
    jest.mocked(customizationPackageProvisioning).mockResolvedValueOnce(replacement);
    await run(function* () {
        yield* allTyped([
            putTyped(manual),
            putTyped(provisioning.build([replacement], [])),
            putTyped(checkUpdate.build(id, replacement.revision)),
        ]);
    }).toPromise();
    await jest.advanceTimersByTimeAsync(0);
    expect(transfer.mock.calls.map(([url]) => url)).toEqual([replacement.selfLinkUrl]);
    expect(updates()).toMatchObject([{ id, revision: replacement.revision, status: "completed", outcome: "unchanged" }]);
    dispatch({ type: SHUTDOWN });
});

it("keeps a check on unrelated provisioning but retires it when an identical archive replaces the installation", async () => {
    const { installed, other, dispatch, updates } = setup();
    let finishOld: (result: ProfileTransferResult) => void;
    transfer.mockReturnValueOnce(new Promise((resolve) => { finishOld = resolve; }));
    dispatch(manual);
    const [old] = updates();
    dispatch(provisioning.build([other, installed], []));
    dispatch(manual);
    expect(updates()[0]).toBe(old);
    expect(transfer).toHaveBeenCalledTimes(1);

    dispatch(provisioning.build([other, { ...installed }], []));
    expect(updates()).toEqual([]);
    dispatch(manual);
    await jest.advanceTimersByTimeAsync(0);
    const [fresh] = updates();
    expect(fresh).toMatchObject({ status: "completed", outcome: "unchanged" });
    expect(fresh.requestId).not.toBe(old.requestId);
    finishOld({ status: "downloaded", size: 30, validators: { etag: "\"stale\"" } });
    await jest.advanceTimersByTimeAsync(0);
    expect(updates()[0]).toBe(fresh);
    dispatch(manual);
    expect(transfer.mock.calls[2][3]).toEqual({ etag: freshTag });
    dispatch({ type: SHUTDOWN });
});

it("drops a pending retry and validator when a new installation has the same id and revision", async () => {
    const { installed, dispatch, updates } = setup();
    dispatch(manual);
    await jest.advanceTimersByTimeAsync(0);
    transfer.mockRejectedValueOnce(new ProfileNetworkError("offline"));
    dispatch(manual);
    await jest.advanceTimersByTimeAsync(0);
    expect(transfer.mock.calls[1][3]).toEqual({ etag: freshTag });
    expect(updates()[0].nextRetry).toBeDefined();
    dispatch(provisioning.build([{ ...installed }], []));
    await jest.advanceTimersByTimeAsync(interval);
    expect(transfer).toHaveBeenCalledTimes(2);
    expect(updates()).toEqual([]);
    dispatch(manual);
    expect(transfer.mock.calls[2][3]).toEqual({});
    dispatch({ type: SHUTDOWN });
});

it("ignores malformed requests without terminating manual checks or automatic recovery", async () => {
    const { dispatch, updates, getState } = setup();
    dispatch({ type: checkUpdate.ID });
    dispatch({ type: checkUpdate.ID, payload: { id } });
    dispatch({ type: requestActivation.ID });
    dispatch({ type: requestActivation.ID, payload: { id, startup: "false" } });
    dispatch({ type: requestActivation.ID, payload: { startup: false } });
    expect(getState().customization.activate.id).toBe(id);
    expect(transfer).not.toHaveBeenCalled();
    transfer.mockRejectedValueOnce(new ProfileNetworkError("offline"));
    dispatch(manual);
    await jest.advanceTimersByTimeAsync(interval);
    expect(transfer).toHaveBeenCalledTimes(2);
    expect(updates()).toMatchObject([{ status: "completed", outcome: "unchanged" }]);
    dispatch({ type: SHUTDOWN });
});

it.each([-1, 1])("measures retries and activation cooldowns in elapsed time across a %i hour clock correction", async (hours) => {
    const { installed, other, dispatch, updates } = setup();
    transfer.mockRejectedValueOnce(new ProfileNetworkError("offline"));
    dispatch(startup);
    await jest.advanceTimersByTimeAsync(interval / 2);
    expect(updates()[0].nextRetry).toBeDefined();
    jest.setSystemTime(Date.now() + hours * 3_600_000);
    dispatch(provisioning.build([other, installed], []));
    dispatch(startup);
    await jest.advanceTimersByTimeAsync(interval / 2 - 1);
    expect(transfer).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(transfer).toHaveBeenCalledTimes(2);
    expect(updates()[0].outcome).toBe("unchanged");

    await jest.advanceTimersByTimeAsync(interval / 2);
    jest.setSystemTime(Date.now() - hours * 3_600_000);
    dispatch(activating.build(id));
    expect(transfer).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(interval / 2);
    dispatch(activating.build(id));
    expect(transfer).toHaveBeenCalledTimes(3);
    dispatch({ type: SHUTDOWN });
});
