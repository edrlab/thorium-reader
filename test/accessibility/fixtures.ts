import { _electron, expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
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
