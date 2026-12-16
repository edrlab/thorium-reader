import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { Readable } from "node:stream";
import {
    acquireProvisionsActivates, archive, deleteProfile, fileProvisionning, fixture, folder, get, id, installed, newer,
    original, originalPath, readProfileAsset, reconcileProfiles, replacement, root, setupProfiles, start, success, updateProfile, url,
} from "./profileTestUtils";
import { ToastType } from "readium-desktop/common/models/toast";
import { customizationActions } from "readium-desktop/common/redux/actions";
import { PROFILE_STAGE_LIMIT_MS } from "readium-desktop/main/customization/provisioning";

const source = path.join(root, "manual.thorium");
const sameTime = "2026-01-02T13:00:00+01:00";

// Interleave a filesystem change with a scan after readdir, without wall-clock sleeps.
function onFirstRead(file: string, action: () => void | Promise<void>) {
    const lstat = fs.promises.lstat;
    const hook = jest.fn(action);
    jest.spyOn(fs.promises, "lstat").mockImplementation(async (name, options) => {
        if (name === file && !hook.mock.calls.length) await hook();
        return lstat(name, options);
    });
    return hook;
}

describe("installed customization profiles", () => {
    setupProfiles();
    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    it("breaks startup ties by filename, removing only duplicates and older versions", async () => {
        const winner = "Z.thorium";
        const conflict = await archive(sameTime);
        fs.writeFileSync(path.join(folder, "alpha.thorium"), conflict);
        fs.writeFileSync(path.join(folder, "older.thorium"), await archive(fixture.created));
        fs.writeFileSync(path.join(folder, winner), await archive(installed));
        const store = await start();
        const { provision } = store.getState().customization;
        expect(provision).toMatchObject([{ id, fileName: winner, version: Date.parse(installed) }]);
        const files = fs.readdirSync(folder);
        expect(files).toHaveLength(2);
        const preserved = files.find((name) => name.endsWith(".conflict"));
        expect(preserved).toBeDefined();
        expect(fs.readFileSync(path.join(folder, preserved))).toEqual(conflict);
        const restarted = await start();
        expect(restarted.getState().customization.provision).toEqual(provision);
    });

    it("keeps the selected archive readable immediately after retiring hard links", async () => {
        fs.linkSync(originalPath, path.join(folder, "second.thorium"));
        fs.linkSync(originalPath, path.join(folder, "third.thorium"));
        const store = await start();
        const [selected] = store.getState().customization.provision;
        expect(fs.readdirSync(folder)).toEqual([original]);
        await expect(readProfileAsset(selected, "logo.svg")).resolves.toEqual(Buffer.from(installed));
        await store.run(deleteProfile, customizationActions.deleteProfile.build(selected)).toPromise();
        expect(fs.readdirSync(folder)).toEqual([]);
    });

    it("keeps the active archive when an earlier filename arrives with the same timestamp", async () => {
        const store = await start();
        const before = store.getState().customization.provision;
        fs.copyFileSync(originalPath, path.join(folder, "duplicate.thorium"));
        await store.run(fileProvisionning, "duplicate.thorium", "add").toPromise();
        fs.writeFileSync(path.join(folder, "conflict.thorium"), await archive(sameTime));
        await store.run(fileProvisionning, "conflict.thorium", "add").toPromise();
        expect(store.getState().customization).toMatchObject({ activate: { id }, provision: before });
        expect(fs.readdirSync(folder).filter((name) => name.endsWith(".thorium"))).toEqual([original]);
        await expect(readProfileAsset(before[0], "logo.svg")).resolves.toEqual(Buffer.from(installed));
    });

    it.each([
        ["Original.thorium", "add"],
        ["Original.thorium", "unlink"],
        ["renamed.thorium", "add"],
        ["renamed.thorium", "unlink"],
    ] as const)("keeps the only archive active after a rename to %s with %s first", async (renamed, first) => {
        const store = await start();
        const temporary = path.join(folder, "rename.part");
        fs.renameSync(originalPath, temporary);
        fs.renameSync(temporary, path.join(folder, renamed));
        for (const event of [first, first === "add" ? "unlink" : "add"] as const) {
            await store.run(fileProvisionning, event === "add" ? renamed : original, event).toPromise();
            expect(fs.readdirSync(folder)).toEqual([renamed]);
            expect(store.getState().customization.activate.id).toBe(id);
        }
        const { provision } = store.getState().customization;
        expect(provision).toMatchObject([{ id, fileName: renamed }]);
        await expect(readProfileAsset(provision[0], "logo.svg")).resolves.toEqual(Buffer.from(installed));
    });

    it.each(["startup", "reconciliation"])("keeps the original when a newer file disappears during %s", async (phase) => {
        const running = phase === "reconciliation" ? await start() : undefined;
        const latest = path.join(folder, "newer.thorium");
        const unrelated = path.join(folder, "z-other.thorium");
        fs.writeFileSync(latest, await archive(newer));
        fs.writeFileSync(unrelated, await archive(installed, "different id"));
        const remove = onFirstRead(unrelated, async () => {
            fs.unlinkSync(latest);
            if (running) await running.run(fileProvisionning, "newer.thorium", "unlink").toPromise();
        });
        const store = running ?? await start();
        if (running) await running.run(reconcileProfiles).toPromise();
        expect(remove).toHaveBeenCalledTimes(1);
        expect(fs.readdirSync(folder).sort()).toEqual([original, "z-other.thorium"]);
        const { activate, provision } = store.getState().customization;
        expect(activate.id).toBe(id);
        expect(provision).toHaveLength(2);
        const active = provision.find((profile) => profile.id === id);
        expect(active).toMatchObject({ fileName: original, version: Date.parse(installed) });
        await expect(readProfileAsset(active, "logo.svg")).resolves.toEqual(Buffer.from(installed));
    });

    it("rechecks a changed archive even when the directory entries stay the same", async () => {
        const store = await start();
        const unrelated = path.join(folder, "z-other.thorium");
        fs.writeFileSync(unrelated, await archive(installed, "different id"));
        fs.writeFileSync(source, await archive(newer));
        onFirstRead(unrelated, () => fs.renameSync(source, originalPath));
        await store.run(reconcileProfiles).toPromise();
        const current = store.getState().customization.provision.find((profile) => profile.id === id);
        expect(current).toMatchObject({ fileName: original, version: Date.parse(newer) });
        await expect(readProfileAsset(current, "logo.svg")).resolves.toEqual(Buffer.from(newer));
    });

    it("retains activation but blocks changed assets while a paused copy overlaps a full scan", async () => {
        const store = await start();
        const previous = store.getState().customization.provision[0];
        const bytes = await archive(newer);
        const split = Math.floor(bytes.length / 2);
        fs.writeFileSync(originalPath, bytes.subarray(0, split));
        const scan = store.run(reconcileProfiles);
        const change = store.run(fileProvisionning, original, "change");
        await expect(readProfileAsset(previous, "logo.svg")).rejects.toThrow("changed since verification");
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(store.getState().customization.provision[0]).toBe(previous);
        fs.appendFileSync(originalPath, bytes.subarray(split));
        await Promise.all([scan.toPromise(), change.toPromise()]);
        expect(store.getState().customization).toMatchObject({ activate: { id }, provision: [{ id, version: Date.parse(newer) }] });
        await expect(readProfileAsset(store.getState().customization.provision[0], "logo.svg")).resolves.toEqual(Buffer.from(newer));
    });

    it("detects an in-place rewrite with the same size and restored modification time", async () => {
        const fixed = new Date(installed);
        fs.utimesSync(originalPath, fixed, fixed);
        const store = await start();
        const previous = store.getState().customization.provision[0];
        const bytes = fs.readFileSync(originalPath);
        fs.writeFileSync(originalPath, bytes);
        fs.utimesSync(originalPath, fixed, fixed);
        await expect(readProfileAsset(previous, "logo.svg")).rejects.toThrow("changed since verification");
        await store.run(reconcileProfiles).toPromise();
        const current = store.getState().customization.provision[0];
        expect(current).not.toBe(previous);
        await expect(readProfileAsset(current, "logo.svg")).resolves.toEqual(Buffer.from(installed));
    });

    it("skips unchanged corrupt archives between scans but retries a locked archive and a repaired copy", async () => {
        const store = await start();
        const damaged = path.join(folder, "damaged.thorium");
        fs.writeFileSync(damaged, "invalid");
        fs.writeFileSync(originalPath, await archive(newer));
        onFirstRead(originalPath, () => { throw Object.assign(new Error("busy"), { code: "EBUSY" }); });
        await store.run(reconcileProfiles).toPromise();
        expect(store.getState().customization).toMatchObject({ activate: { id }, provision: [{ version: Date.parse(installed) }] });
        jest.restoreAllMocks();
        const reopened = onFirstRead(damaged, () => undefined);
        await store.run(reconcileProfiles).toPromise();
        expect(reopened).not.toHaveBeenCalled();
        expect(store.getState().customization.provision[0].version).toBe(Date.parse(newer));
        fs.writeFileSync(damaged, await archive(replacement, "different id"));
        await store.run(reconcileProfiles).toPromise();
        expect(reopened).toHaveBeenCalledTimes(1);
        expect(store.getState().customization.provision).toHaveLength(2);
    });

    it.each(["replacement", "update", "rename"])("ignores a queued deletion after a profile %s", async (change) => {
        const store = await start();
        const [selected] = store.getState().customization.provision;
        const request = customizationActions.deleteProfile.build(selected);
        const file = change === "rename" ? path.join(folder, "moved.thorium") : originalPath;
        if (change === "rename") fs.renameSync(originalPath, file);
        else fs.writeFileSync(file, await archive(newer, change === "replacement" ? "different id" : undefined));
        const bytes = fs.readFileSync(file);
        await store.run(reconcileProfiles).toPromise();
        const current = store.getState().customization;
        expect(current.provision).toMatchObject([{
            fileName: path.basename(file),
            id: change === "replacement" ? "https://example.org/another" : id,
            version: Date.parse(change === "rename" ? installed : newer),
        }]);

        await store.run(deleteProfile, request).toPromise();
        expect(store.getState().customization).toBe(current);
        expect(fs.readFileSync(file)).toEqual(bytes);
    });

    it("deletes unobserved signed versions of the same ID while preserving unrelated and rejected files", async () => {
        const store = await start();
        const [selected] = store.getState().customization.provision;
        fs.writeFileSync(path.join(folder, "other.thorium"), await archive(newer, "different id"));
        fs.writeFileSync(path.join(folder, "invalid.thorium"), await archive(newer, "bad signature"));
        fs.writeFileSync(path.join(folder, "older.thorium"), await archive(fixture.created));
        fs.writeFileSync(path.join(folder, "newer.thorium"), await archive(newer));
        fs.copyFileSync(originalPath, path.join(folder, "duplicate.thorium"));
        await store.run(deleteProfile, customizationActions.deleteProfile.build(selected)).toPromise();
        expect(fs.readdirSync(folder).sort()).toEqual(["invalid.thorium", "other.thorium"]);
        expect(store.getState().customization.activate.id).toBe("");
        const restarted = await start();
        expect(restarted.getState().customization).toMatchObject({ activate: { id: "" }, provision: [{ fileName: "other.thorium" }] });
    });

    it.each(["EBUSY", "timeout"])("preserves the installed version when deletion cannot check a duplicate (%s)", async (failure) => {
        const store = await start();
        const older = path.join(folder, "older.thorium");
        fs.writeFileSync(older, await archive(fixture.created));
        let resume: () => void;
        const blocked = new Promise<void>((resolve) => { resume = resolve; });
        const read = onFirstRead(older, () => {
            if (failure === "EBUSY") throw Object.assign(new Error("File busy"), { code: "EBUSY" });
            return blocked;
        });
        if (failure === "timeout") jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
        const request = customizationActions.deleteProfile.build(store.getState().customization.provision[0]);
        const deletion = store.run(deleteProfile, request);
        try {
            if (failure === "timeout") await jest.advanceTimersByTimeAsync(PROFILE_STAGE_LIMIT_MS);
        } finally {
            resume();
        }
        await deletion.toPromise();
        expect(read).toHaveBeenCalledTimes(1);
        expect(store.getState()).toMatchObject({
            toast: { type: ToastType.Error, data: "message.notifications.profileDeleteFailed" },
            customization: { activate: { id }, provision: [{ id, fileName: original, version: Date.parse(installed) }] },
        });
        await expect(readProfileAsset(store.getState().customization.provision[0], "logo.svg")).resolves.toEqual(Buffer.from(installed));
        expect(fs.existsSync(older)).toBe(true);
        await store.run(deleteProfile, request).toPromise();
        expect(fs.readdirSync(folder)).toEqual([]);
        expect(store.getState().customization).toMatchObject({ activate: { id: "" }, provision: [] });
    });

    it("deletes a matching copy that arrives while checking an unrelated archive", async () => {
        const store = await start();
        const [selected] = store.getState().customization.provision;
        const unrelated = path.join(folder, "other.thorium");
        const bytes = await archive(newer, "different id");
        fs.writeFileSync(unrelated, bytes);
        const added = onFirstRead(unrelated, async () => {
            fs.copyFileSync(originalPath, path.join(folder, "late.thorium"));
            await store.run(fileProvisionning, "late.thorium", "add").toPromise();
        });
        await store.run(deleteProfile, customizationActions.deleteProfile.build(selected)).toPromise();
        expect(added).toHaveBeenCalledTimes(1);
        expect(fs.readdirSync(folder)).toEqual(["other.thorium"]);
        expect(fs.readFileSync(unrelated)).toEqual(bytes);
        expect(store.getState().customization).toMatchObject({ activate: { id: "" }, provision: [{ fileName: "other.thorium" }] });
        const restarted = await start();
        expect(restarted.getState().customization).toEqual(store.getState().customization);
    });

    it("keeps a replacement active when an old unlink arrives before its add", async () => {
        const store = await start();
        fs.writeFileSync(source, await archive(newer));
        fs.renameSync(source, originalPath);
        await store.run(fileProvisionning, original, "unlink").toPromise();
        const current = store.getState().customization;
        expect(current).toMatchObject({ activate: { id }, provision: [{ fileName: original, version: Date.parse(newer) }] });
        await store.run(fileProvisionning, original, "add").toPromise();
        expect(store.getState().customization).toBe(current);
    });

    it("recovers after the managed folder disappears and accepts a subsequent import", async () => {
        const store = await start();
        fs.renameSync(folder, path.join(root, "previous-folder"));
        await store.run(reconcileProfiles).toPromise();
        expect(store.getState().customization).toMatchObject({ activate: { id: "" }, provision: [] });
        fs.writeFileSync(source, await archive(newer));
        await store.run(acquireProvisionsActivates, customizationActions.acquire.build(source)).toPromise();
        expect(store.getState().customization).toMatchObject({ activate: { id }, provision: [{ id, version: Date.parse(newer) }] });
    });

    it("repairs missed additions, replacements and removals without reactivating a deleted profile", async () => {
        const store = await start();
        const extra = path.join(folder, "extra.thorium");
        fs.writeFileSync(extra, await archive(installed, "different id"));
        fs.writeFileSync(source, await archive(newer));
        fs.renameSync(source, originalPath);
        await store.run(reconcileProfiles).toPromise();
        const { provision } = store.getState().customization;
        expect(provision).toHaveLength(2);
        const updated = provision.find((profile) => profile.id === id);
        await expect(readProfileAsset(updated, "logo.svg")).resolves.toEqual(Buffer.from(newer));

        fs.unlinkSync(originalPath);
        await store.run(reconcileProfiles).toPromise();
        expect(store.getState().customization).toMatchObject({ activate: { id: "" }, provision: [{ fileName: "extra.thorium" }] });
        fs.writeFileSync(originalPath, await archive(replacement));
        await store.run(reconcileProfiles).toPromise();
        expect(store.getState().customization.activate.id).toBe("");
        expect(store.getState().customization.provision).toHaveLength(2);
    });

    it.each([
        [sameTime, ToastType.Error, "message.notifications.profileVersionConflict", ""],
        [fixture.created, ToastType.Info, "message.notifications.profileOlderVersion", id],
    ] as const)("handles manual import of %s without replacing the installed version", async (version, type, data, active) => {
        const store = await start();
        store.dispatch(customizationActions.activating.build(""));
        fs.writeFileSync(source, await archive(version));
        await store.run(acquireProvisionsActivates, customizationActions.acquire.build(source)).toPromise();
        expect(store.getState()).toMatchObject({
            toast: { type, data },
            customization: { activate: { id: active }, provision: [{ id, fileName: original, version: Date.parse(installed) }] },
        });
        expect(fs.readdirSync(folder)).toEqual([original]);
        expect(fs.existsSync(source)).toBe(true);
    });

    it("activates a re-signed copy without replacing the archive or reporting a conflict", async () => {
        const store = await start();
        store.dispatch(customizationActions.activating.build(""));
        const bytes = fs.readFileSync(originalPath);
        fs.writeFileSync(source, await archive(installed));
        await store.run(acquireProvisionsActivates, customizationActions.acquire.build(source)).toPromise();
        expect(store.getState().customization.activate.id).toBe(id);
        expect(store.getState().toast.type).not.toBe(ToastType.Error);
        expect(fs.readdirSync(folder)).toEqual([original]);
        expect(fs.readFileSync(originalPath)).toEqual(bytes);
    });

    it.each(["import", "delete"])("discards a late update after a concurrent %s without watcher callbacks", async (operation) => {
        const store = await start();
        const [selected] = store.getState().customization.provision;
        get.mockImplementationOnce(async () => {
            if (operation === "import") {
                fs.writeFileSync(source, await archive(replacement));
                await store.run(acquireProvisionsActivates, customizationActions.acquire.build(source)).toPromise();
            } else {
                await store.run(deleteProfile, customizationActions.deleteProfile.build(selected)).toPromise();
            }
            return { ...success, body: Readable.from([await archive(newer)]) };
        });
        await store.run(updateProfile, id).toPromise();
        const { provision } = store.getState().customization;
        if (operation === "import") {
            expect(provision).toMatchObject([{ id, version: Date.parse(replacement) }]);
            await expect(readProfileAsset(provision[0], "logo.svg")).resolves.toEqual(Buffer.from(replacement));
        } else {
            expect(provision).toEqual([]);
        }
        expect(fs.readdirSync(folder)).toEqual(provision.map(({ fileName }) => fileName));
        const restarted = await start();
        expect(restarted.getState().customization.provision).toEqual(provision);
    });

    it.each([true, false])("invalidates only matching downloads when deletion occurs before the import ID is known (same ID: %s)", async (sameId) => {
        const store = await start();
        const [selected] = store.getState().customization.provision;
        get.mockImplementationOnce(async () => {
            await store.run(deleteProfile, customizationActions.deleteProfile.build(selected)).toPromise();
            return { ...success, body: Readable.from([await archive(newer, sameId ? undefined : "different id")]) };
        });
        await store.run(acquireProvisionsActivates, customizationActions.acquire.build(url)).toPromise();
        const { activate, provision, lock } = store.getState().customization;
        expect(provision).toHaveLength(sameId ? 0 : 1);
        expect(activate.id).toBe(sameId ? "" : "https://example.org/another");
        expect(lock.state).toBe(sameId ? "IDLE" : "ACTIVATING");
        expect(fs.readdirSync(folder)).toEqual(provision.map(({ fileName }) => fileName));
    });

    it("runs a different profile's check while suppressing a second request for the same ID", async () => {
        fs.writeFileSync(path.join(folder, "second.thorium"), await archive(installed, "different id"));
        const store = await start();
        get.mockImplementationOnce(async () => {
            await store.run(updateProfile, id).toPromise();
            await store.run(updateProfile, "https://example.org/another").toPromise();
            return { ...success, body: Readable.from([await archive(newer)]) };
        });
        get.mockResolvedValueOnce({ ...success, body: Readable.from([await archive(newer, "different id")]) });
        await store.run(updateProfile, id).toPromise();
        expect(get).toHaveBeenCalledTimes(2);
        expect(store.getState().customization.provision.map(({ version }) => version)).toEqual([Date.parse(newer), Date.parse(newer)]);
    });

    it("only cleans abandoned Thorium staging files at startup", async () => {
        const stale = [randomUUID() + ".part", "a".repeat(21) + "_update.part", "b".repeat(21) + "_import.part"];
        const fresh = randomUUID() + ".part";
        const unrelated = ["personal.part", "12345678-9abc-1def-8123-456789abcdef.part"];
        const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
        for (const name of [...stale, ...unrelated]) {
            const file = path.join(folder, name);
            fs.writeFileSync(file, "");
            fs.utimesSync(file, old, old);
        }
        fs.writeFileSync(path.join(folder, fresh), "");
        await start();
        expect(fs.readdirSync(folder).sort()).toEqual([original, fresh, ...unrelated].sort());
    });
});
