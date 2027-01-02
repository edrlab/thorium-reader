import { _electron, expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import * as path from "node:path";
import { closeTestApp, collectCoverage } from "../e2e/coverage";

const root = path.resolve(__dirname, "../..");

export const test = base.extend<{ app: ElectronApplication; library: Page; reader: Page; publicationPath: string; caretShortcut: string }>({
    caretShortcut: ["", { option: true }],
    publicationPath: [path.join(root, "projects/opds-progression/fixtures/accessible_epub_3.epub"), { option: true }],
    app: async ({ publicationPath, caretShortcut }, use, info) => {
        if (caretShortcut) {
            const folder = info.outputPath("profile", "keyboardShortcuts");
            await mkdir(folder, { recursive: true });
            await writeFile(path.join(folder, "user_.json"), JSON.stringify({ ToggleCaretBrowsing: { key: caretShortcut } }));
        }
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
            await collectCoverage(app);
        } finally {
            await closeTestApp(app, info.outputPath("profile"));
        }
    },
    library: async ({ app }, use) => {
        await use(await thoriumWindow(app, "library"));
    },
    reader: async ({ app }, use) => {
        await use(await thoriumWindow(app, "reader"));
    },
});

export async function thoriumWindow(app: ElectronApplication, kind: "library" | "reader") {
    const find = () => app.windows().find((win) => win.url().split(/[?#]/, 1)[0].endsWith("/index_" + kind + ".html"));
    await expect.poll(() => !!find(), { timeout: 25_000, message: "Waiting for " + kind }).toBe(true);
    return find()!;
}

export async function setAppZoom(app: ElectronApplication, page: Page, zoom: 1 | 2 | 4) {
    const win = await app.browserWindow(page);
    await win.evaluate((window, factor) => {
        window.setContentSize(1280, 800);
        window.webContents.setZoomFactor(factor);
    }, zoom);
    await expect.poll(() => page.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([1280 / zoom, 800 / zoom]);
}

export async function applyTextSpacing(page: Page) {
    await page.addStyleTag({ content: `
        :is(main, [role=dialog], [role=region]) * {
            line-height: 1.5 !important;
            letter-spacing: 0.12em !important;
            word-spacing: 0.16em !important;
        }
        :is(main, [role=dialog], [role=region]) p { margin-bottom: 2em !important; }
    ` });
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

export async function selectPreface(reader: Page, app: ElectronApplication) {
    const id = await openPreface(reader, app);
    const selection = () => app.evaluate(({ webContents }, guestId) => webContents.fromId(guestId)?.executeJavaScript(
        "({focused: document.hasFocus(), type: getSelection().type, text: getSelection().toString().trim()})"), id);
    await reader.keyboard.press("F7");
    const enabled = () => app.evaluate(({ webContents }, guestId) => webContents.fromId(guestId)?.caretBrowsingEnabled, id);
    await expect.poll(enabled).toBe(true);
    await expect.poll(() => reader.evaluate(() => document.activeElement?.tagName)).toBe("WEBVIEW");
    await expect.poll(selection).toMatchObject({ focused: true, type: "Caret" });
    for (let i = 0; i < 7; i++) {
        await reader.keyboard.press("Shift+ArrowRight");
    }
    await expect.poll(selection).toMatchObject({ text: "Preface" });
    return { enabled, selection };
}
