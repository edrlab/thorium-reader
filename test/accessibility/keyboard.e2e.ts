import { expect } from "@playwright/test";
import { applyTextSpacing, openPreface, selectPreface, setAppZoom, test, thoriumWindow } from "./fixtures";

const resetZoom = process.platform === "darwin" ? "Meta+Digit0" : "Control+Shift+Digit0";

test("interface zoom works from the book and reader controls independently of fixed-layout reset", async ({ app, reader }) => {
    await setAppZoom(app, reader, 1);
    await openPreface(reader, app);
    const readerWindow = await app.browserWindow(reader);
    const zoom = () => readerWindow.evaluate(win => Math.round(win.webContents.getZoomFactor() * 100));
    await reader.keyboard.press("ControlOrMeta+Shift+Equal");
    await expect.poll(zoom).toBe(110);
    await reader.getByRole("button", { name: "Reader settings", exact: true }).focus();
    await reader.keyboard.press("Control+Digit0");
    await reader.keyboard.press("ControlOrMeta+NumpadAdd");
    await expect.poll(zoom).toBe(125);
    await reader.keyboard.press("ControlOrMeta+NumpadSubtract");
    await expect.poll(zoom).toBe(110);
    for (let i = 0; i < 8; i++) {
        await reader.keyboard.press("ControlOrMeta+Equal");
    }
    await expect.poll(() => reader.evaluate(() => window.innerWidth)).toBe(320);
    await reader.keyboard.press("ControlOrMeta+Minus");
    await expect.poll(zoom).toBe(300);
    await reader.keyboard.press(resetZoom);
    await expect.poll(zoom).toBe(100);
    for (let i = 0; i < 6; i++) {
        await reader.keyboard.press("ControlOrMeta+Minus");
    }
    await expect.poll(zoom).toBe(50);
});

test("interface zoom from a library search field applies to current and future readers", async ({ app, library, reader }) => {
    await expect(reader.locator("webview").first()).toBeVisible();
    const readerWindow = await app.browserWindow(reader);
    const libraryWindow = await app.browserWindow(library);
    await libraryWindow.evaluate(win => win.show());
    await library.bringToFront();
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    await dialog.getByPlaceholder("Type to search a shortcut").press("ControlOrMeta+Minus");
    await expect.poll(() => libraryWindow.evaluate(win => Math.round(win.webContents.getZoomFactor() * 100))).toBe(90);
    await expect.poll(() => readerWindow.evaluate(win => Math.round(win.webContents.getZoomFactor() * 100))).toBe(90);
    await library.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await reader.bringToFront();
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await expect.poll(() => reader.isClosed()).toBe(true);
    await library.bringToFront();
    await library.getByRole("main").getByText("Accessible EPUB 3", { exact: true }).first().click();
    const reopened = await thoriumWindow(app, "reader");
    await expect(reopened.locator("webview").first()).toBeVisible();
    const reopenedWindow = await app.browserWindow(reopened);
    await expect.poll(() => reopenedWindow.evaluate(win => Math.round(win.webContents.getZoomFactor() * 100))).toBe(90);
    await reopened.keyboard.press(resetZoom);
    await expect.poll(() => libraryWindow.evaluate(win => win.webContents.getZoomFactor())).toBe(1);
});

test("editing interface zoom captures shortcuts without zooming and updates the open reader", async ({ app, reader, library }) => {
    await expect(reader.locator("webview").first()).toBeVisible();
    const win = await app.browserWindow(library);
    await win.evaluate(window => window.show());
    await library.bringToFront();
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    await dialog.getByPlaceholder("Type to search a shortcut").fill("Zoom In on the Interface");
    await dialog.getByRole("button", { name: /^Edit \(Zoom In on the Interface\)/ }).click();
    const capture = dialog.locator("[data-shortcut-capture]");
    await capture.press("ControlOrMeta+Equal");
    await capture.press("ControlOrMeta+F8");
    await dialog.getByRole("button", { name: /^Save \(Zoom In on the Interface\)/ }).click();
    await expect(dialog.getByRole("button", { name: /^Edit \(Zoom In on the Interface\)/ })).toHaveAttribute("aria-label", /F8/);
    expect(await win.evaluate(window => window.webContents.getZoomFactor())).toBe(1);
    await library.keyboard.press("Escape");
    await reader.bringToFront();
    await reader.keyboard.press("ControlOrMeta+F8");
    const readerWindow = await app.browserWindow(reader);
    const zoom = () => readerWindow.evaluate(window => Math.round(window.webContents.getZoomFactor() * 100));
    await expect.poll(zoom).toBe(110);
    await reader.keyboard.press("ControlOrMeta+Equal");
    await reader.keyboard.press("ControlOrMeta+Shift+Equal");
    await reader.keyboard.press("ControlOrMeta+NumpadAdd");
    await reader.keyboard.press("ControlOrMeta+Minus");
    await expect.poll(zoom).toBe(100);
});

test("the library grid and table fit the main area at 400% zoom", async ({ library, reader, app }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
    await setAppZoom(app, library, 4);
    const main = library.getByRole("main");
    for (const name of ["Grid", "Table"]) {
        const view = library.getByRole("button", { name, exact: true });
        await view.press("Enter");
        await expect(view).toHaveAttribute("aria-pressed", "true");
        await expect(main.getByText("Accessible EPUB 3", { exact: true }).first()).toBeVisible();
        await expect.poll(() => main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
});

test("a docked navigation panel becomes modal at compact zoom and closes on selection", async ({ app, reader }) => {
    await expect(reader.locator("webview").first()).toBeVisible();
    await setAppZoom(app, reader, 1);
    const navigation = reader.getByRole("button", { name: "Navigation", exact: true });
    await navigation.press("Enter");
    await reader.getByRole("button", { name: "Dock panel to the right" }).press("Enter");
    const region = reader.getByRole("region", { name: "Navigation", exact: true });
    await expect(region).toBeVisible();
    await reader.locator("[data-reader-navigation-trigger]").focus();
    await setAppZoom(app, reader, 4);
    const dialog = reader.getByRole("dialog", { name: "Navigation", exact: true });
    await expect(dialog).toHaveClass(/popover_dialog_reader/);
    await expect(dialog).toBeFocused();
    await setAppZoom(app, reader, 1);
    await expect(region).toBeFocused();
    await setAppZoom(app, reader, 4);
    await expect(dialog).toBeFocused();
    await dialog.getByText("Preface", { exact: true }).first().click();
    await expect(dialog).toBeHidden();
    await expect(reader.locator("#publication_viewport")).toBeInViewport({ ratio: 0.9 });
    await setAppZoom(app, reader, 1);
    await navigation.press("Enter");
    await expect(region).toBeVisible();
});

test("the open dock section picker keeps keyboard focus when zoom makes the dock modal", async ({ app, reader }) => {
    await expect(reader.locator("webview").first()).toBeVisible();
    await setAppZoom(app, reader, 1);
    await reader.getByRole("button", { name: "Reader settings", exact: true }).press("Enter");
    await reader.getByRole("button", { name: "Dock panel to the right" }).press("Enter");
    const picker = reader.locator('[data-focus-id="reader-settings-nav"]');
    await expect(reader.getByRole("region", { name: "Reader settings" })).toBeVisible();
    await picker.press("Enter");
    const list = reader.getByRole("listbox");
    const listHasFocus = () => list.evaluate(el => el.contains(document.activeElement));
    await expect.poll(listHasFocus).toBe(true);
    await setAppZoom(app, reader, 2);
    await expect(reader.locator(".popover_dialog_reader")).toHaveAttribute("role", "dialog");
    await expect(list).toBeVisible();
    await expect.poll(listHasFocus).toBe(true);
    await reader.keyboard.press("Escape");
    await expect(list).toBeHidden();
    await expect(picker).toBeFocused();
    await expect(reader.getByRole("dialog", { name: "Reader settings" })).toBeVisible();
    const background = reader.locator("[data-reader-navigation-trigger]");
    await expect.poll(() => background.evaluate(el => !!el.closest("[inert], [aria-hidden=true]"))).toBe(true);
    await reader.keyboard.press("Escape");
    await expect(reader.locator(".popover_dialog_reader")).toBeHidden();
    await expect(reader.getByRole("button", { name: "Reader settings", exact: true })).toBeFocused();
});

for (const kind of ["Bookmark", "Annotation"] as const) {
    test(`an existing ${kind.toLowerCase()} keeps its draft and selection across dock breakpoints`, async ({ app, reader }) => {
        await setAppZoom(app, reader, 1);
        if (kind === "Annotation") {
            await selectPreface(reader, app);
        } else {
            await openPreface(reader, app);
        }
        await reader.keyboard.press(kind === "Bookmark" ? "Alt+Shift+b" : "Alt+Shift+a");
        const editor = reader.getByRole("dialog", { name: kind, exact: true });
        const name = kind + " note";
        await editor.getByRole("textbox", { name }).fill("Original note");
        await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect(editor).toBeHidden();

        await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
        await reader.getByRole("tab", { name: kind + "s", exact: true }).press("Enter");
        await reader.getByRole("button", { name: "Dock panel to the right" }).press("Enter");
        const dock = reader.locator(".popover_dialog_reader");
        await dock.getByRole("button", { name: "Edit", exact: true }).press("Enter");
        const note = dock.getByRole("textbox", { name });
        await expect(note).toHaveValue("Original note");
        await note.fill("Unsaved revision");
        await note.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 8));
        for (const zoom of [2, 4, 1] as const) {
            await setAppZoom(app, reader, zoom);
            await expect(dock).toHaveRole(zoom === 1 ? "region" : "dialog");
            await expect(note).toBeFocused();
            await expect(note).toHaveValue("Unsaved revision");
            expect(await note.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([2, 8]);
        }
        await dock.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect(note).toBeHidden();
        await expect(dock.getByText("Unsaved revision", { exact: true })).toBeVisible();
    });
}

for (const zoom of [2, 4] as const) {
    test(`reader toolbar, search and settings reflow at ${zoom * 100}% zoom`, async ({ app, reader }) => {
        await expect(reader.locator("webview").first()).toBeVisible();
        await setAppZoom(app, reader, zoom);
        const viewport = reader.locator("#publication_viewport");
        await expect(viewport).toBeInViewport({ ratio: 0.9 });
        await expect.poll(() => viewport.evaluate(el => el.clientHeight)).toBeGreaterThan(30);
        const settings = reader.getByRole("button", { name: "Reader settings" });
        await expect(settings).toBeInViewport({ ratio: 0.98 });
        await expect(reader.getByRole("button", { name: "Zen mode", exact: true })).toBeInViewport({ ratio: 0.98 });

        await reader.getByRole("button", { name: "Search publication" }).press("Enter");
        const search = reader.getByRole("searchbox");
        await search.fill("Preface");
        await search.press("Enter");
        await expect(reader.getByRole("button", { name: /^\d+ match(?:es)?$/ })).toBeInViewport({ ratio: 0.98 });
        await expect(reader.locator(".searchActions button").last()).toBeInViewport({ ratio: 0.98 });
        for (const name of ["Go backward", "Go forward"]) {
            const arrow = reader.getByRole("button", { name, exact: true });
            await expect.poll(() => arrow.evaluate(el => {
                const { x, y, width, height } = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
            })).toBe(true);
        }
        await search.press("Escape");
        await expect(search).toBeHidden();

        await applyTextSpacing(reader);
        await settings.press("Enter");
        const fits = () => reader.locator(".settings_container, .settings_content, .popover_dialog_reader")
            .evaluateAll(els => els.length > 0 && els.every(el => el.scrollWidth <= el.clientWidth + 1));
        for (const name of ["Display", "Advanced", "Text"]) {
            const tab = reader.getByRole("tab", { name, exact: true });
            await tab.press("Enter");
            await expect(tab).toHaveAttribute("aria-selected", "true");
            await expect.poll(fits).toBe(true);
        }
        await reader.getByRole("button", { name: "Dock panel to the right" }).press("Enter");
        const dock = reader.getByRole("dialog", { name: "Reader settings" });
        await expect(dock).toHaveClass(/popover_dialog_reader/);
        await dock.locator('[data-focus-id="reader-settings-nav"]').press("Shift+Tab");
        await expect.poll(() => dock.evaluate(el => el.contains(document.activeElement))).toBe(true);
        const toggle = dock.getByRole("switch", { name: "Deactivate text formatting" });
        await toggle.focus();
        await expect.poll(fits).toBe(true);
        await expect.poll(() => viewport.evaluate(el => el.clientWidth)).toBeGreaterThan(0);
        // React Aria visually hides the native input within the painted switch.
        await expect(dock.locator("label:has(#allow-custom)")).toBeInViewport({ ratio: 0.9 });
        await dock.getByRole("button", { name: "Close", exact: true }).press("Enter");
        await expect(dock).toBeHidden();
        await expect(settings).toBeFocused();
        await expect(viewport).toBeInViewport({ ratio: 0.9 });

        await setAppZoom(app, reader, 1);
        await expect(settings).toBeFocused();
        const navigation = reader.getByRole("button", { name: "Navigation", exact: true });
        await navigation.focus();
        await setAppZoom(app, reader, zoom);
        await expect(navigation).toBeFocused();

        await reader.getByRole("button", { name: "Search publication" }).press("Enter");
        await expect(search).toBeVisible();
        await settings.press("Enter");
        await expect(dock).toHaveClass(/isOnSearch/);
        await expect(dock).toBeInViewport({ ratio: 0.98 });
        await toggle.focus();
        await expect(dock.locator("label:has(#allow-custom)")).toBeInViewport({ ratio: 0.9 });
    });
}
