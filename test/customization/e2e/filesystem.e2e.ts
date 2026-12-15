import { expect } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { test } from "./fixtures";

const recovery = { timeout: 48_000 };

test("Paused external copy", async ({ profile }) => {
    const second = profile.pack(2, { self: false });
    await profile.start(profile.pack(1, { self: false }));
    await profile.activate();
    await profile.dismissWelcome();

    // Leave the archive incomplete longer than Chokidar's two-second size stability threshold.
    const split = Math.floor(second.length / 2);
    fs.writeFileSync(profile.installed, second.subarray(0, split));
    await pause(3200);
    await expect(profile.radio).toBeChecked();
    await expect(profile.page.getByText("Edition 1", { exact: true })).toBeVisible();
    fs.appendFileSync(profile.installed, second.subarray(split));
    await expect(profile.page.getByText("Edition 2", { exact: true })).toBeVisible();
    await expect(profile.radio).toBeChecked();
    await expect(profile.page.getByRole("alertdialog")).toHaveCount(0);
    await profile.assertInstalled(second);
});

test("Abandoned external copy and repair", async ({ profile }) => {
    const second = profile.pack(2, { self: false });
    await profile.start(profile.pack(1, { self: false }));
    await profile.activate();
    await profile.dismissWelcome();

    const partial = second.subarray(0, Math.floor(second.length / 2));
    fs.writeFileSync(profile.installed, partial);
    await expect(profile.radio).toHaveCount(0, { timeout: 22_000 });
    const vanilla = profile.page.getByRole("radio", { name: "Thorium vanilla" });
    await expect(vanilla).toBeChecked();
    await profile.assertInstalled(partial);

    fs.writeFileSync(profile.installed, second);
    await expect(profile.page.getByText("Edition 2", { exact: true })).toBeVisible();
    await expect(profile.radio).not.toBeChecked();
    await expect(vanilla).toBeChecked();
    await expect(profile.page.getByRole("alertdialog")).toHaveCount(0);
    await profile.assertInstalled(second);
});

test("Rapid replacements during self-update", async ({ profile }) => {
    const replacements = [2, 3, 4, 5].map((version) => profile.pack(version, { self: false }));
    const stale = profile.pack(6);
    const download = profile.holdDownload();
    await profile.start(profile.pack(1));
    await profile.activate();
    await profile.dismissWelcome();
    const pending = await download;
    await expect(profile.status).toContainText("Checking for updates");

    const next = path.join(profile.data, "replacement.thorium");
    for (const archive of replacements) {
        fs.writeFileSync(next, archive);
        fs.renameSync(next, profile.installed);
    }
    await expect(profile.page.getByText("Edition 5", { exact: true })).toBeVisible();
    await expect(profile.status).toBeEmpty();
    // Even a later timestamp cannot supersede the installation that replaced the request's original target.
    pending.end(stale);
    await profile.assertInstalled(replacements[replacements.length - 1]);
    await expect(profile.radio).toBeChecked();
    await expect(profile.page.getByText("Edition 5", { exact: true })).toBeVisible();
    await expect(profile.check).toHaveCount(0);
    expect(profile.requests).toHaveLength(1);
});

test("Case-only profile rename", async ({ profile }) => {
    test.setTimeout(75_000);
    const first = profile.pack(1);
    const second = profile.pack(2);
    profile.respond = (_req, response) => response.end(first);
    await profile.start(first);
    await profile.activate();
    await profile.dismissWelcome();
    await expect(profile.status).toContainText("Up to date");

    const renamed = "Installed.THORIUM";
    fs.renameSync(profile.installed, path.join(profile.folder, renamed));
    await expect(profile.radio).toHaveValue(renamed, recovery);
    await expect(profile.radio).toBeChecked();
    profile.respond = (_req, response) => response.end(second);
    await profile.check.click();
    await expect(profile.status).toContainText("Profile updated");
    await profile.assertInstalled(second, renamed);
    await expect(profile.radio).toBeChecked();
});

test("Recreated profile directory", async ({ profile }) => {
    test.setTimeout(110_000);
    const first = profile.pack(1, { self: false });
    const second = profile.pack(2, { self: false });
    const third = profile.pack(3, { self: false });
    await profile.start(first);
    const old = path.join(profile.data, "previous-folder");
    fs.renameSync(profile.folder, old);
    fs.mkdirSync(profile.folder, { recursive: true });
    fs.writeFileSync(profile.installed, second);
    await expect(profile.page.getByText("Edition 2", { exact: true })).toBeVisible(recovery);

    // The old folder still exists. Further events must come from the new directory.
    fs.writeFileSync(profile.installed, third);
    await expect(profile.page.getByText("Edition 3", { exact: true })).toBeVisible(recovery);
    await profile.assertInstalled(third);
    expect(fs.readFileSync(path.join(old, "installed.thorium")).equals(first)).toBe(true);
});

test("Linked profile directory", async ({ profile }) => {
    test.setTimeout(75_000);
    const target = path.join(profile.data, "other-folder");
    fs.renameSync(profile.folder, target);
    // A scan of the linked target would select the newer edition and retire the older one.
    fs.writeFileSync(path.join(target, "first.thorium"), profile.pack(1, { self: false }));
    fs.writeFileSync(path.join(target, "second.thorium"), profile.pack(2, { self: false }));
    const third = profile.pack(3, { self: false });
    fs.symlinkSync(target, profile.folder, process.platform === "win32" ? "junction" : "dir");
    try {
        await profile.launch();
        await profile.page.getByRole("button", { name: "Application Settings" }).click();
        await profile.page.getByRole("tab", { name: "Profiles" }).click();
        await expect(profile.page.getByRole("radio", { name: "Thorium vanilla" })).toBeChecked();
        await expect(profile.radio).toHaveCount(0);
    } finally {
        if (fs.lstatSync(profile.folder, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(profile.folder);
    }

    fs.mkdirSync(profile.folder, { recursive: true });
    fs.writeFileSync(profile.installed, third);
    await expect(profile.page.getByText("Edition 3", { exact: true })).toBeVisible(recovery);
    await profile.assertInstalled(third);
    expect(fs.readdirSync(target).sort()).toEqual(["first.thorium", "second.thorium"]);
});
