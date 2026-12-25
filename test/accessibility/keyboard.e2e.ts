import { expect, type Locator, type Page } from "@playwright/test";
import { applyTextSpacing, openPreface, selectPreface, setAppZoom, test } from "./fixtures";

for (const viaInfo of [true, false]) {
    test("the keyboard can confirm deletion from " + (viaInfo ? "publication details" : "the card menu"), async ({ library, reader }) => {
        await reader.getByRole("button", { name: /Close this reading window/ }).click();
        await library.bringToFront();
        await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
        const menu = library.getByRole("button", { name: /Menu.*Accessible EPUB 3/ }).first();
        await expect(menu).toBeVisible();
        await menu.press("Enter");
        const info = library.getByRole("button", { name: "About publication" });
        await expect(info).toBeFocused();
        if (viaInfo) {
            await library.keyboard.press("Enter");
            const details = library.getByRole("dialog", { name: "About publication" });
            await details.getByRole("button", { name: "Delete", exact: true }).press("Enter");
        } else {
            await library.keyboard.press("Tab");
            const remove = library.getByRole("button", { name: "Delete", exact: true });
            if (!await remove.evaluate((el) => el === document.activeElement)) {
                // A previously opened publication also has a Mark as read action.
                await library.keyboard.press("Tab");
            }
            await expect(remove).toBeFocused();
            await library.keyboard.press("Enter");
            const confirmation = library.getByRole("alertdialog", { name: "Delete publication?" });
            await expect(confirmation.getByRole("button", { name: "Cancel" })).toBeFocused();
            await library.keyboard.press("Escape");
            await expect(remove).toBeFocused();
            await library.keyboard.press("Enter");
        }
        const dialog = library.getByRole("alertdialog", { name: "Delete publication?" });
        await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
        const confirm = dialog.getByRole("button", { name: "Yes" });
        await expect(confirm).toBeEnabled();
        await library.keyboard.press("Tab");
        await expect(confirm).toBeFocused();
        await library.keyboard.press(viaInfo ? "Space" : "Enter");
        await expect(dialog).toBeHidden();
        await expect(menu).toHaveCount(0);
        await expect(library.getByRole("main").getByRole("button", { name: "Import publication" })).toBeFocused();
    });
}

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

async function expectPublicationFocus(reader: Page, focused: boolean) {
    await expect.poll(() => reader.locator("#publication_viewport").evaluate((viewport) => {
        const ring = getComputedStyle(viewport, "::after");
        return {
            webview: document.activeElement?.tagName === "WEBVIEW",
            width: ring.borderTopWidth,
            style: ring.borderTopStyle,
            pointerEvents: ring.pointerEvents,
        };
    })).toMatchObject(focused ?
        { webview: true, width: "2px", style: "solid", pointerEvents: "none" } :
        { webview: false, width: "0px" });
}

test("Tab and Shift+Tab mark the publication focus stop in a chapter without links", async ({ reader, app }) => {
    const guest = await openPreface(reader, app);
    const zen = reader.getByRole("button", { name: "Zen mode", exact: true });
    await zen.focus();
    await expect(zen).toBeFocused();
    await expectPublicationFocus(reader, false);
    // An inset outline behind the opaque webview can pass a computed-style check.
    const { x, y } = await reader.locator("#publication_viewport").boundingBox();
    const edge = () => reader.screenshot({ clip: { x: x + 12, y, width: 20, height: 2 } });
    const unfocused = await edge();
    await reader.keyboard.press("Tab");
    await expectPublicationFocus(reader, true);
    await expect.poll(edge).not.toEqual(unfocused);
    const guestState = () => app.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript(
        "({focused: document.hasFocus(), links: document.querySelectorAll('a[href], area[href], [role=link]').length})"), guest);
    await expect.poll(guestState).toEqual({ focused: true, links: 0 });

    await reader.keyboard.press("Tab");
    await expect(reader.getByRole("button", { name: "Go backward", exact: true })).toBeFocused();
    await expectPublicationFocus(reader, false);
    await expect.poll(edge).toEqual(unfocused);
    await reader.keyboard.press("Shift+Tab");
    await expectPublicationFocus(reader, true);
    await reader.keyboard.press("Shift+Tab");
    await expect(zen).toBeFocused();
    await expectPublicationFocus(reader, false);
});

test("scrollable Zen mode keeps the exit button visible on focus and restores the toolbar", async ({ reader, app }) => {
    const guest = await openPreface(reader, app);
    await reader.getByRole("button", { name: "Reader settings" }).click();
    await reader.getByRole("tab", { name: "Display", exact: true }).click();
    const scrollable = reader.getByRole("radio", { name: "Scrollable", exact: true });
    await scrollable.press("Space");
    await expect(scrollable).toBeChecked();
    await reader.keyboard.press("Escape");
    await expect(scrollable).toBeHidden();
    await expect.poll(() => app.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript(
        "!document.documentElement.classList.contains('r2-css-paginated')"), guest)).toBe(true);
    await reader.mouse.move(10, 10);

    const zen = reader.getByRole("button", { name: "Zen mode", exact: true });
    const exit = reader.getByRole("button", { name: "Exit Zen mode", exact: true });
    await zen.press("Enter");
    await expect(exit).toBeFocused();
    await expect(exit).toHaveCSS("opacity", "1");
    await expect(exit).toHaveCSS("outline-style", "solid");
    await reader.keyboard.press("Tab");
    await expectPublicationFocus(reader, true);
    await reader.keyboard.press("Shift+Tab");
    await expect(exit).toBeFocused();
    await expect(exit).toHaveCSS("opacity", "1");
    await expectPublicationFocus(reader, false);
    await reader.keyboard.press("Enter");
    await expect(zen).toBeFocused();

    await reader.keyboard.press("Tab");
    await expectPublicationFocus(reader, true);
    await reader.keyboard.press("Control+Shift+F11");
    await expect(exit).toBeAttached();
    await expectPublicationFocus(reader, true);
    await reader.keyboard.press("Control+Shift+F11");
    await expect(zen).toBeAttached();
    await expectPublicationFocus(reader, true);
});

test("F7 enables keyboard text selection in the EPUB guest", async ({ reader, app }) => {
    const { enabled } = await selectPreface(reader, app);
    await reader.keyboard.press("Alt+Shift+a");
    const note = reader.getByRole("textbox", { name: "Annotation note" });
    await expect(note).toBeVisible();
    await reader.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(note).toBeHidden();
    await reader.getByRole("button", { name: "Navigation", exact: true }).focus();
    await reader.keyboard.press("F7");
    await expect.poll(enabled).toBe(false);
});

async function checkFormattingSwitch(reader: Page, toggle: Locator) {
    await expect(toggle).toBeFocused();
    const initial = await toggle.isChecked();
    for (const checked of [!initial, initial]) {
        await reader.keyboard.press("Space");
        await expect(toggle).toBeChecked({ checked });
        await expect(toggle).toBeFocused();
    }
}

test("the text formatting switch keeps focus through repeated keyboard toggles", async ({ reader }) => {
    await reader.getByRole("button", { name: "Reader settings" }).click();
    await reader.getByRole("tab", { name: "Text", exact: true }).click();
    const toggle = reader.getByRole("switch", { name: "Deactivate text formatting" });
    await toggle.focus();
    await checkFormattingSwitch(reader, toggle);
});

test("Tab reaches Find after the search field with its own visible outline", async ({ reader }) => {
    await reader.getByRole("button", { name: "Search publication" }).click();
    const input = reader.getByRole("searchbox");
    await input.fill("book");
    await input.press("Tab");
    const find = reader.getByRole("button", { name: "Find", exact: true });
    await expect(find).toBeFocused();
    await expect(find).toHaveCSS("outline-style", "solid");
    await reader.keyboard.press("Shift+Tab");
    await expect(input).toBeFocused();
});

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
        const dock = reader.getByRole("region", { name: "Reader settings" });
        const toggle = dock.getByRole("switch", { name: "Deactivate text formatting" });
        await toggle.focus();
        await expect.poll(fits).toBe(true);
        await expect.poll(() => viewport.evaluate(el => el.clientWidth)).toBeGreaterThan(0);
        // React Aria visually hides the native input within the painted switch.
        await expect(dock.locator("label:has(#allow-custom)")).toBeInViewport({ ratio: 0.9 });
        await checkFormattingSwitch(reader, toggle);
        await dock.getByRole("button", { name: "Close", exact: true }).press("Enter");
        await expect(dock).toBeHidden();
        await expect(viewport).toBeInViewport({ ratio: 0.9 });
    });
}
