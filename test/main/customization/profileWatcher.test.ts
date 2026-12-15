import { afterEach, beforeEach, expect, it, jest } from "@jest/globals";
import chokidar, { type FSWatcher } from "chokidar";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { runSaga } from "redux-saga";
import { call as callTyped } from "typed-redux-saga/macro";
import { fileProvisionning, reconcileProfiles } from "readium-desktop/main/redux/sagas/customization";
import { watchProfileChanges } from "readium-desktop/main/redux/sagas/event";

jest.mock("chokidar", () => ({ watch: jest.fn() }));
jest.mock("node:fs", () => ({ ...jest.requireActual<typeof import("node:fs")>("node:fs"), existsSync: jest.fn(() => true) }));
jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({ app: { listeners: () => [] as const, on: jest.fn() } }));
jest.mock("readium-desktop/main/customization/provisioning", () => ({ customizationWellKnownFolder: "profiles" }));
jest.mock("readium-desktop/main/redux/sagas/customization", () => ({ fileProvisionning: jest.fn(), reconcileProfiles: jest.fn() }));
jest.mock("readium-desktop/common/constant", () => ({ USER_DATA_FOLDER: "test" }));
jest.mock("readium-desktop/common/services/translator", () => ({}));
jest.mock("readium-desktop/main/catalogUrls", () => ({}));
jest.mock("readium-desktop/main/di", () => ({}));
jest.mock("readium-desktop/main/event", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/api/browser/browse", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/api/opds/feed", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/api/publication/import", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/api/publication/search", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/win/library", () => ({}));
jest.mock("readium-desktop/utils/lcp", () => ({}));
jest.mock("readium-desktop/utils/log", () => ({}));

function nextWatcher() {
    const watcher = Object.assign(new EventEmitter(), { close: jest.fn(async () => undefined) });
    jest.mocked(chokidar.watch).mockReturnValueOnce(watcher as unknown as FSWatcher);
    return watcher;
}

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
});
afterEach(() => {
    jest.useRealTimers();
});

it("reconciles once on ready and preserves changes arriving during a slow scan in order", async () => {
    const watcher = nextWatcher();
    let finish: () => void;
    const scan = new Promise<void>((resolve) => { finish = resolve; });
    jest.mocked(reconcileProfiles).mockImplementationOnce(function* () { yield* callTyped(() => scan); });
    const task = runSaga({}, watchProfileChanges);
    try {
        expect(chokidar.watch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ ignoreInitial: true }));
        watcher.emit("ready");
        watcher.emit("all", "add", "profiles/download.thorium.part");
        const changes = Array.from({ length: 20 }, (_, i) => [`${i}.thorium`, "add"]);
        changes.push(["0.thorium", "change"], ["1.thorium", "unlink"]);
        for (const [file, event] of changes) watcher.emit("all", event, "profiles/" + file);
        expect(fileProvisionning).not.toHaveBeenCalled();
        finish();
        await jest.advanceTimersByTimeAsync(0);
        expect(reconcileProfiles).toHaveBeenCalledTimes(1);
        expect(jest.mocked(fileProvisionning).mock.calls).toEqual(changes);
    } finally {
        task.cancel();
    }
    expect(watcher.close).toHaveBeenCalledTimes(1);
});

it("retries a missing directory and recovers from watcher errors without concurrent subscriptions", async () => {
    jest.mocked(existsSync).mockReturnValueOnce(false);
    const failed = nextWatcher();
    const recovered = nextWatcher();
    const task = runSaga({}, watchProfileChanges);
    try {
        expect(reconcileProfiles).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(29_999);
        expect(chokidar.watch).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        failed.emit("error", new Error("Unavailable"));
        failed.emit("error", new Error("Still unavailable"));
        expect(failed.close).toHaveBeenCalledTimes(1);
        expect(reconcileProfiles).toHaveBeenCalledTimes(2);
        await jest.advanceTimersByTimeAsync(30_000);
        recovered.emit("ready");
        recovered.emit("all", "add", "profiles/updated.thorium");
        expect(reconcileProfiles).toHaveBeenCalledTimes(3);
        expect(chokidar.watch).toHaveBeenCalledTimes(2);
        expect(fileProvisionning).toHaveBeenCalledWith("updated.thorium", "add");
    } finally {
        task.cancel();
    }
    expect(recovered.close).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
});
