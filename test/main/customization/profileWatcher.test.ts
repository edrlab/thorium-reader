import { afterEach, beforeEach, expect, it, jest } from "@jest/globals";
import chokidar, { type FSWatcher } from "chokidar";
import { EventEmitter } from "node:events";
import { type BigIntStats, lstatSync } from "node:fs";
import { runSaga } from "redux-saga";
import { call as callTyped } from "typed-redux-saga/macro";
import { fileProvisionning, reconcileProfiles } from "readium-desktop/main/redux/sagas/customization";
import { watchProfileChanges } from "readium-desktop/main/redux/sagas/event";

jest.mock("chokidar", () => ({ watch: jest.fn() }));
jest.mock("node:fs", () => ({
    ...jest.requireActual<typeof import("node:fs")>("node:fs"), existsSync: () => true, lstatSync: jest.fn(),
}));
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

const directory = { dev: 1n, ino: 2n, isDirectory: () => true } as BigIntStats;

beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    jest.mocked(lstatSync).mockReturnValue(directory);
});
afterEach(() => {
    jest.useRealTimers();
});

it("coalesces a backlog during verification into one scan and resumes per-file notifications", async () => {
    const watcher = nextWatcher();
    let finish: () => void;
    const scan = new Promise<void>((resolve) => { finish = resolve; });
    jest.mocked(reconcileProfiles).mockImplementationOnce(function* () { yield* callTyped(() => scan); });
    const task = runSaga({}, watchProfileChanges);
    try {
        expect(chokidar.watch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
            ignoreInitial: true, followSymlinks: false, depth: 0,
        }));
        watcher.emit("ready");
        watcher.emit("all", "add", "profiles/download.thorium.part");
        for (let i = 0; i < 1_000; i++) watcher.emit("all", "change", "profiles/0.thorium");
        watcher.emit("all", "unlink", "profiles/1.thorium");
        watcher.emit("all", "add", "profiles/2.thorium");
        await jest.advanceTimersByTimeAsync(30_000);
        expect(fileProvisionning).not.toHaveBeenCalled();
        finish();
        await jest.advanceTimersByTimeAsync(0);
        expect(reconcileProfiles).toHaveBeenCalledTimes(2);
        expect(fileProvisionning).not.toHaveBeenCalled();
        watcher.emit("all", "add", "profiles/download.thorium.part");
        watcher.emit("all", "add", "profiles/3.THORIUM");
        watcher.emit("all", "change", "profiles/3.THORIUM");
        watcher.emit("all", "unlink", "profiles/3.THORIUM");
        expect(jest.mocked(fileProvisionning).mock.calls).toEqual([
            ["3.THORIUM", "add"], ["3.THORIUM", "change"], ["3.THORIUM", "unlink"],
        ]);
    } finally {
        task.cancel();
    }
    expect(watcher.close).toHaveBeenCalledTimes(1);
});

it("skips periodic scans during slow verification while still detecting a moved directory", async () => {
    const original = nextWatcher();
    const moved = nextWatcher();
    let finish: () => void;
    function* slowScan() {
        yield* callTyped(() => new Promise<void>((resolve) => { finish = resolve; }));
    }
    jest.mocked(reconcileProfiles).mockImplementationOnce(slowScan).mockImplementationOnce(slowScan);
    const task = runSaga({}, watchProfileChanges);
    try {
        original.emit("ready");
        await jest.advanceTimersByTimeAsync(65_000);
        finish();
        await jest.advanceTimersByTimeAsync(0);
        expect(reconcileProfiles).toHaveBeenCalledTimes(1);
        original.emit("all", "add", "profiles/next.thorium");
        expect(fileProvisionning).toHaveBeenCalledWith("next.thorium", "add");

        await jest.advanceTimersByTimeAsync(25_000);
        expect(reconcileProfiles).toHaveBeenCalledTimes(2);
        jest.mocked(lstatSync).mockReturnValue({ ...directory, ino: 3n });
        await jest.advanceTimersByTimeAsync(30_000);
        expect(original.close).toHaveBeenCalledTimes(1);
        finish();
        await jest.advanceTimersByTimeAsync(0);
        expect(chokidar.watch).toHaveBeenCalledTimes(2);
        moved.emit("ready");
        moved.emit("all", "change", "profiles/moved.thorium");
        expect(fileProvisionning).toHaveBeenCalledWith("moved.thorium", "change");
    } finally {
        task.cancel();
    }
    expect(jest.getTimerCount()).toBe(0);
});

it.each(["missing", "symlink"])("waits for a real directory when %s and recovers after a watcher error", async (kind) => {
    jest.mocked(lstatSync).mockReturnValueOnce(kind === "missing" ? undefined : {
        ...directory, isDirectory: () => false, isSymbolicLink: () => true,
    });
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

it("reconciles missed changes despite ongoing activity and replaces a subscription to a moved directory", async () => {
    const original = nextWatcher();
    const moved = nextWatcher();
    const recreated = nextWatcher();
    const task = runSaga({}, watchProfileChanges);
    try {
        original.emit("ready");
        await jest.advanceTimersByTimeAsync(29_999);
        original.emit("all", "change", "profiles/visible.thorium");
        expect(reconcileProfiles).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1);
        expect(reconcileProfiles).toHaveBeenCalledTimes(2);
        expect(original.close).not.toHaveBeenCalled();

        jest.mocked(lstatSync).mockReturnValue({ ...directory, ino: 3n });
        await jest.advanceTimersByTimeAsync(30_000);
        expect(original.close).toHaveBeenCalledTimes(1);
        expect(chokidar.watch).toHaveBeenCalledTimes(2);
        original.emit("all", "add", "profiles/stale.thorium");
        moved.emit("ready");
        moved.emit("unlinkDir", "profiles/child");
        expect(moved.close).not.toHaveBeenCalled();
        moved.emit("unlinkDir", "profiles");
        expect(moved.close).toHaveBeenCalledTimes(1);
        expect(chokidar.watch).toHaveBeenCalledTimes(3);
        recreated.emit("ready");
        recreated.emit("all", "add", "profiles/new.thorium");
        expect(jest.mocked(fileProvisionning).mock.calls).toEqual([
            ["visible.thorium", "change"], ["new.thorium", "add"],
        ]);
    } finally {
        task.cancel();
    }
    expect(recreated.close).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
});
