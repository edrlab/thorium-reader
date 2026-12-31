import { _electron, expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";

const root = path.resolve(__dirname, "../..");

export const test = base.extend<{ app: ElectronApplication; library: Page; reader: Page; publicationPath: string }>({
    publicationPath: [path.join(root, "projects/opds-progression/fixtures/accessible_epub_3.epub"), { option: true }],
    app: async ({ publicationPath }, provide, info) => {
        const failure = info.outputPath("main-process-error.log");
        const app = await _electron.launch({
            cwd: root,
            args: [
                path.join(root, "test/customization/e2e/electron.cjs"),
                "--user-data-dir=" + info.outputPath("profile"),
                "--lang=en-US",
                publicationPath,
            ],
        });
        const main = app.process();
        try {
            // Playwright disconnects the debugger during quit. Surface late exceptions without a modal dialog.
            await app.evaluate(({ app: electron }, file) => {
                process.on("uncaughtException", error => {
                    process.getBuiltinModule("node:fs").writeFileSync(file, error.stack ?? String(error));
                    electron.exit(1);
                });
            }, failure);
            await provide(app);
        } finally {
            await app.close();
            if (existsSync(failure)) {
                throw new Error(readFileSync(failure, "utf8"));
            }
            expect(main.exitCode, "Electron main process exit code").toBe(0);
        }
    },
    library: async ({ app }, provide) => {
        await provide(await thoriumWindow(app, "library"));
    },
    reader: async ({ app }, provide) => {
        await provide(await thoriumWindow(app, "reader"));
    },
});

async function thoriumWindow(app: ElectronApplication, kind: "library" | "reader") {
    const find = () => app.windows().find((win) => win.url().split(/[?#]/, 1)[0].endsWith("/index_" + kind + ".html"));
    await expect.poll(() => !!find(), { timeout: 25_000, message: "Waiting for " + kind }).toBe(true);
    return find()!;
}

export async function openPreface(reader: Page, app: ElectronApplication) {
    await expect(reader.locator("webview").first()).toBeVisible();
    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    await reader.getByText("Preface", { exact: true }).first().click();
    const guest = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .find((wc) => wc.getType() === "webview" && wc.getURL().includes("/pr01.xhtml") && !wc.isLoading())?.id);
    await expect.poll(guest).toBeTruthy();
    const id = (await guest())!;
    // The guest can report a focused heading before the reader finishes handing focus to it.
    await expect.poll(() => reader.evaluate(() => document.activeElement?.tagName)).toBe("WEBVIEW");
    await expect.poll(() => app.evaluate(({ webContents }, guestId) => webContents.fromId(guestId)?.executeJavaScript(
        "document.hasFocus() && document.activeElement.id === 'preface_h'"), id)).toBe(true);
    return id;
}
