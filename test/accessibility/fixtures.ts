import { _electron, expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import * as path from "node:path";

const root = path.resolve(__dirname, "../..");

export const test = base.extend<{ app: ElectronApplication; library: Page; reader: Page; publicationPath: string }>({
    publicationPath: [path.join(root, "projects/opds-progression/fixtures/accessible_epub_3.epub"), { option: true }],
    app: async ({ publicationPath }, use, info) => {
        const app = await _electron.launch({
            executablePath: process.env.THORIUM_TEST_PACKAGE || process.env.THORIUM_TEST_ELECTRON || undefined,
            cwd: root,
            args: [
                ...(process.env.THORIUM_TEST_PACKAGE ? [] : [path.join(root, "test/customization/e2e/electron.cjs")]),
                "--user-data-dir=" + info.outputPath("profile"),
                "--lang=en-US",
                publicationPath,
            ],
        });
        try {
            if (process.env.THORIUM_TEST_PACKAGE) {
                expect(await app.evaluate(({ app: electron }) => ({
                    packaged: electron.isPackaged,
                    version: process.versions.electron,
                }))).toEqual({ packaged: true, version: require("../../package-lock.json").packages["node_modules/electron"].version });
            }
            await use(app);
        } finally {
            // A stalled Electron shutdown must fail its own test without blocking the next profile.
            const child = app.process();
            let timedOut = false;
            const timer = setTimeout(() => {
                if (child.exitCode === null && child.signalCode === null) {
                    timedOut = true;
                    child.kill();
                }
            }, 15_000);
            try {
                await app.close();
                if (timedOut) throw new Error("Electron test app did not exit within 15 seconds");
            } finally {
                clearTimeout(timer);
            }
        }
    },
    library: async ({ app }, use) => {
        await use(await thoriumWindow(app, "library"));
    },
    reader: async ({ app, publicationPath }, use) => {
        const reader = await thoriumWindow(app, "reader");
        // The toolbar can become interactive before the initial EPUB guest has attached.
        if (publicationPath.endsWith(".epub")) {
            await expect.poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents()
                .some(wc => wc.getType() === "webview" && !wc.isLoading() && /\.x?html?(?:[?#]|$)/i.test(wc.getURL()))),
            { message: "Initial publication document loaded", timeout: 25_000 }).toBe(true);
        }
        await use(reader);
    },
});

async function thoriumWindow(app: ElectronApplication, kind: "library" | "reader") {
    const find = () => app.windows().find((win) => win.url().split(/[?#]/, 1)[0].endsWith("/index_" + kind + ".html"));
    await expect.poll(() => !!find(), { timeout: 25_000, message: "Waiting for " + kind }).toBe(true);
    return find()!;
}

export async function enableScreenReader(app: ElectronApplication, library: Page, reader: Page) {
    await library.bringToFront();
    if (process.env.THORIUM_TEST_SCREEN_READER !== "1") {
        // Simulate only Electron detection. Exercise the real footer and open reader.
        await app.evaluate(({ app }) => {
            app.getAccessibilitySupportFeatures = () => ["screenReader"];
            app.setAccessibilitySupportEnabled(true);
            app.emit("accessibility-support-changed", {} as Electron.Event, true);
        });
    }
    const invite = library.getByRole("alert").filter({ hasText: "Optimize for screen reader" });
    await invite.getByRole("link", { name: "Yes", exact: true }).press("Enter");
    await expect(invite).toBeHidden();
    await expect.poll(() => reader.evaluate(() =>
        (window as Window & { READIUM2?: { accessibilitySupportEnabled: boolean } }).READIUM2?.accessibilitySupportEnabled,
    )).toBe(true);
    await reader.bringToFront();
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
    // Closing the note editor can precede both the host focus handoff and the guest redraw.
    const expectSavedNote = async (kind: "Bookmark" | "Annotation") => {
        await expect.poll(() => reader.evaluate(() => document.activeElement?.tagName)).toBe("WEBVIEW");
        await expect.poll(() => app.evaluate(({ webContents }, { guest, group }) =>
            webContents.fromId(guest)?.executeJavaScript(
                `document.hasFocus() && document.querySelectorAll(".R2_CLASS_HIGHLIGHT_CONTAINER[data-group=${group}]").length`),
        { guest: id, group: kind.toLowerCase() })).toBe(1);
    };
    return { enabled, selection, expectSavedNote };
}
