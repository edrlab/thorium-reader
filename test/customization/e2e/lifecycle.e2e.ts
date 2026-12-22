import { expect } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "./fixtures";

test("File import", async ({ profile }) => {
    const source = path.join(profile.data, "publisher.thorium");
    const first = profile.pack(1);
    const second = profile.pack(2);
    fs.writeFileSync(source, first);
    const download = profile.holdDownload();
    await profile.launch(source);
    await profile.dismissWelcome();
    await profile.settings();
    await expect(profile.radio).toBeChecked();
    await expect(profile.status).toContainText("Checking for updates");
    (await download).end(second);
    await expect(profile.status).toContainText("Profile updated");
    const installed = await profile.radio.inputValue();
    await profile.assertInstalled(second, installed);
    expect(fs.readFileSync(source).equals(first)).toBe(true);
});

test("Identical reinstall", async ({ profile }) => {
    const first = profile.pack(1);
    const newer = profile.pack(2);
    const stale = profile.pack(3);
    const download = profile.holdDownload();
    await profile.start(first);
    await profile.check.click();
    await expect(profile.status).toContainText("Checking for updates");
    const pending = await download;

    // Replace the file atomically with the same bytes and let Thorium's real watcher detect the new installation.
    const replacement = path.join(profile.data, "replacement.thorium");
    fs.writeFileSync(replacement, first);
    fs.renameSync(replacement, profile.installed);
    await expect(profile.status).toBeEmpty();
    profile.respond = (_req, res) => res.end(newer);
    await profile.check.click();
    await expect(profile.status).toContainText("Profile updated");
    pending.end(stale);
    await profile.assertInstalled(newer);
    await expect(profile.status).toContainText("Profile updated");
    expect(profile.requests).toHaveLength(2);
});

test("A profile update closes the old deletion confirmation", async ({ profile }) => {
    const second = profile.pack(2);
    const download = profile.holdDownload();
    await profile.start(profile.pack(1));
    await profile.check.click();
    await expect(profile.status).toContainText("Checking for updates");
    await profile.page.getByRole("radiogroup").getByRole("button", { name: "Delete" }).click();
    const confirm = profile.page.getByRole("dialog").filter({ hasNot: profile.page.getByRole("tablist") })
        .getByRole("button", { name: "Delete", exact: true });
    await expect(confirm).toBeVisible();
    (await download).end(second);
    await expect(confirm).toHaveCount(0);
    await expect(profile.status).toContainText("Profile updated");
    await profile.assertInstalled(second);
});

test("Deletion during download", async ({ profile }) => {
    const second = profile.pack(2);
    const download = profile.holdDownload();
    await profile.start(profile.pack(1));
    await profile.activate();
    await profile.dismissWelcome();
    const pending = await download;
    await expect(profile.status).toContainText("Checking for updates");
    await profile.page.getByRole("radiogroup").getByRole("button", { name: "Delete" }).click();
    await profile.page.getByRole("dialog").filter({ hasNot: profile.page.getByRole("tablist") })
        .getByRole("button", { name: "Delete", exact: true }).click();
    await expect(profile.radio).toHaveCount(0);
    await expect(profile.page.getByRole("radio", { name: "Thorium vanilla" })).toBeChecked();
    pending.end(second);
    await expect.poll(() => fs.readdirSync(profile.folder)).toEqual([]);
    await expect(profile.radio).toHaveCount(0);
});

test("Switch before retry", async ({ profile }) => {
    const first = profile.pack(1);
    profile.respond = (_request, res) => res.writeHead(429).end();
    await profile.start(first);
    await profile.activate();
    await profile.dismissWelcome();
    await expect(profile.status).toContainText("Thorium will try again on");
    await profile.page.getByRole("radiogroup").getByText("Thorium vanilla", { exact: true }).click();
    await expect(profile.radio).not.toBeChecked();
    await expect(profile.status).not.toContainText("try again on");
    await expect(profile.status).toContainText("Could not check for updates");
    await profile.assertInstalled(first);
});

test("Shutdown during download", async ({ profile }) => {
    const first = profile.pack(1);
    const second = profile.pack(2);
    const download = profile.holdDownload();
    await profile.start(first);
    await profile.check.click();
    const pending = await download;
    pending.write(second.subarray(0, 100));
    await expect.poll(() => fs.readdirSync(profile.folder).some((name) =>
        name.endsWith(".part") && fs.statSync(path.join(profile.folder, name)).size > 0)).toBe(true);
    await profile.app.close();
    await expect.poll(() => pending.destroyed).toBe(true);
    await profile.assertInstalled(first);

    profile.respond = (_req, res) => res.end(second);
    await profile.launch();
    await profile.settings();
    await expect(profile.status).toBeEmpty();
    await profile.check.click();
    await expect(profile.status).toContainText("Profile updated");
    await profile.assertInstalled(second);
});
