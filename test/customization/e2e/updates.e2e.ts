import { expect } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { test } from "./fixtures";

test("Manual update", async ({ profile }) => {
    const installed = profile.pack(1);
    const updated = profile.pack(2, { self: false });
    const request = profile.holdDownload();
    await profile.start(installed);
    const vanilla = profile.page.getByRole("radio", { name: "Thorium vanilla" });
    await expect(vanilla).toBeChecked();
    await expect(profile.page.getByRole("radiogroup").getByRole("button", { name: /Check for updates/ })).toHaveCount(1);
    await profile.check.click();
    const download = await request;
    const prefix = updated.subarray(0, 100);
    download.write(prefix);
    await expect(profile.status).toContainText("Checking for updates");
    await expect(profile.check).toBeDisabled();
    await expect.poll(() => {
        const parts = fs.readdirSync(profile.folder).filter((name) => name.endsWith(".part"));
        return parts.length === 1 && fs.readFileSync(path.join(profile.folder, parts[0])).equals(prefix);
    }, { message: "Only the received bytes should be staged" }).toBe(true);
    expect(fs.readFileSync(profile.installed).equals(installed)).toBe(true);
    await expect(profile.check).toBeFocused();
    await profile.page.keyboard.press("Enter");
    download.end(updated.subarray(prefix.length));
    await expect(profile.status).toContainText("Profile updated");
    await expect(profile.status).toContainText("Last checked on");
    await expect(profile.check).toHaveCount(0);
    await expect(profile.page.getByRole("radiogroup").getByText(profile.title, { exact: true })).toBeFocused();
    await expect(vanilla).toBeChecked();
    expect(profile.requests).toHaveLength(1);
    await profile.assertInstalled(updated);
});

test("Startup recovery", async ({ profile }) => {
    const first = profile.pack(1);
    const second = profile.pack(2);
    profile.respond = (_request, response) => {
        response.setHeader("ETag", "\"original\"");
        response.end(first);
    };
    await profile.start(first);
    await profile.activate();
    await profile.dismissWelcome();
    await expect(profile.status).toContainText("Up to date");
    await profile.app.close();
    const abandoned = path.join(profile.folder, randomUUID() + ".part");
    fs.writeFileSync(abandoned, "interrupted transfer");
    fs.utimesSync(abandoned, 1, 1);
    fs.writeFileSync(path.join(profile.folder, "broken.thorium"), "incomplete ZIP");
    profile.respond = (_request, response) => response.end(second);
    await profile.launch();
    await profile.settings();
    await expect(profile.radio).toBeChecked();
    await expect(profile.status).toContainText("Profile updated");
    await expect(profile.page.getByText("Edition 2", { exact: true })).toBeVisible();
    expect(profile.requests).toHaveLength(2);
    expect(profile.requests[1].headers["if-none-match"]).toBeUndefined();
    expect(fs.existsSync(abandoned)).toBe(false);
    expect(fs.readFileSync(profile.installed).equals(second)).toBe(true);
});

for (const [title, version, edition, outcome] of [
    ["Different identifier", 3, { identifier: "thorium-manifest://e2e.someone-else" }, "could not verify"],
    ["Older edition", 1, {}, "installed profile is newer"],
    ["Version conflict", 2, { description: "Different content" }, "content differs"],
    ["Truncated archive", 3, {}, "could not verify"],
] as const) {
    test(title, async ({ profile }) => {
        const installed = profile.pack(2);
        const candidate = profile.pack(version, edition);
        const rejected = title === "Truncated archive" ? candidate.subarray(0, -40) : candidate;
        const recovery = profile.pack(3);
        profile.respond = (_req, res) => {
            res.setHeader("ETag", "\"rejected\"");
            res.end(rejected);
        };
        await profile.start(installed);
        await profile.check.click();
        await expect(profile.status).toContainText(outcome);
        await expect(profile.status).not.toContainText("try again on");
        await profile.assertInstalled(installed);
        profile.respond = (_req, res) => res.end(recovery);
        await profile.check.click();
        await expect(profile.status).toContainText("Profile updated");
        expect(profile.requests[1].headers["if-none-match"]).toBeUndefined();
        await profile.assertInstalled(recovery);
    });
}

test("Untrusted signature", async ({ profile }) => {
    const first = profile.pack(1);
    const pair = generateKeyPairSync("ec", { namedCurve: "secp521r1" });
    fs.writeFileSync(path.join(profile.data, "private.pem"), pair.privateKey.export({ type: "pkcs8", format: "pem" }));
    fs.writeFileSync(path.join(profile.data, "public.pem"), pair.publicKey.export({ type: "spki", format: "pem" }));
    const otherSigner = profile.pack(2, {}, profile.data);
    profile.respond = (_req, res) => res.end(otherSigner);
    await profile.start(first);
    await profile.check.click();
    await expect(profile.status).toContainText("could not verify");
    await profile.assertInstalled(first);
});

test("Manual retry", async ({ profile }) => {
    const first = profile.pack(1);
    const second = profile.pack(2);
    profile.respond = (_req, res) => res.writeHead(503).end();
    await profile.start(first);
    await profile.activate();
    await profile.dismissWelcome();
    await expect(profile.status).toContainText("Thorium will try again on");
    await profile.assertInstalled(first);
    profile.respond = (_req, res) => res.end(second);
    await profile.page.getByRole("button", { name: "Try again " + profile.title }).click();
    await expect(profile.status).toContainText("Profile updated");
    await expect(profile.status).not.toContainText("try again on");
    await expect(profile.page.getByRole("alertdialog")).toHaveCount(0);
    await profile.assertInstalled(second);
    await profile.page.getByRole("radiogroup").getByText("Thorium vanilla", { exact: true }).click();
    await expect(profile.radio).not.toBeChecked();
    await profile.activate();
    await profile.dismissWelcome();
    await expect(profile.status).toContainText("Profile updated");
    expect(profile.requests).toHaveLength(2);
});

test("Inactive network failure", async ({ profile }) => {
    const first = profile.pack(1);
    profile.respond = (_req, res) => res.writeHead(503).end();
    await profile.start(first);
    await profile.check.click();
    await expect(profile.status).toContainText("Could not check for updates");
    await expect(profile.status).not.toContainText("try again on");
    await expect(profile.page.getByRole("radio", { name: "Thorium vanilla" })).toBeChecked();
    await profile.assertInstalled(first);
});
