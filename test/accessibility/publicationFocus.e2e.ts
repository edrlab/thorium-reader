import { expect, type Page } from "@playwright/test";
import { openPreface, test } from "./fixtures";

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

test("Tab and Shift+Tab show EPUB focus without Playwright focus emulation", async ({ reader, library, app }) => {
    // Emulation keeps document.hasFocus() true even when Electron transfers focus to the guest.
    const session = await reader.context().newCDPSession(reader);
    await session.send("Emulation.setFocusEmulationEnabled", { enabled: false });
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
    await expect.poll(edge).not.toEqual(unfocused);
    await reader.keyboard.press("Shift+Tab");
    await expect(zen).toBeFocused();
    await expectPublicationFocus(reader, false);

    await reader.keyboard.press("Tab");
    await expectPublicationFocus(reader, true);
    await expect.poll(edge).not.toEqual(unfocused);
    const readerWindow = await app.browserWindow(reader);
    const libraryWindow = await app.browserWindow(library);
    await libraryWindow.evaluate((win) => { win.show(); win.focus(); });
    await expect.poll(() => readerWindow.evaluate((win) => win.isFocused())).toBe(false);
    await expect.poll(edge).toEqual(unfocused);
    await readerWindow.evaluate((win) => win.focus());
    await expectPublicationFocus(reader, true);
    await expect.poll(edge).not.toEqual(unfocused);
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
