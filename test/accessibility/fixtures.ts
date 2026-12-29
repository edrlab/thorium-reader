import { _electron, expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import * as path from "node:path";

const root = path.resolve(__dirname, "../..");

export const test = base.extend<{ app: ElectronApplication; library: Page; reader: Page; publicationPath: string }>({
    publicationPath: [path.join(root, "projects/opds-progression/fixtures/accessible_epub_3.epub"), { option: true }],
    app: async ({ publicationPath }, use, info) => {
        const app = await _electron.launch({
            cwd: root,
            args: [
                path.join(root, "test/customization/e2e/electron.cjs"),
                "--user-data-dir=" + info.outputPath("profile"),
                "--lang=en-US",
                publicationPath,
            ],
        });
        try {
            await use(app);
        } finally {
            await app.close();
        }
    },
    library: async ({ app }, use) => {
        await use(await thoriumWindow(app, "library"));
    },
    reader: async ({ app }, use) => {
        await use(await thoriumWindow(app, "reader"));
    },
});

async function thoriumWindow(app: ElectronApplication, kind: "library" | "reader") {
    const find = () => app.windows().find((win) => win.url().split(/[?#]/, 1)[0].endsWith("/index_" + kind + ".html"));
    await expect.poll(() => !!find(), { timeout: 25_000, message: "Waiting for " + kind }).toBe(true);
    return find()!;
}

// Exercise the real save and recovery paths using only this test's isolated profile.
export function noteStore(app: ElectronApplication) {
    const file = ["sqlite-database-dev", "sqlite-database"]
        .map(folder => test.info().outputPath("profile", folder, "db.sqlite")).find(existsSync);
    if (!file) throw new Error("Missing test profile database");
    const execute = (sql: string) => app.evaluate((_, args) => {
        const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
        const db = new DatabaseSync(args.file);
        try {
            return db.prepare(args.sql).all();
        } finally {
            db.close();
        }
    }, { file, sql });
    return {
        blockInserts: () => execute("CREATE TRIGGER block_notes BEFORE INSERT ON notes BEGIN SELECT RAISE(FAIL, 'test'); END"),
        allowInserts: () => execute("DROP TRIGGER block_notes"),
        annotations: () => execute(`SELECT note_id AS uuid, json_extract(note_json, '$.textualValue') AS comment
            FROM notes WHERE json_extract(note_json, '$.group') = 'annotation' ORDER BY id`),
    };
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
