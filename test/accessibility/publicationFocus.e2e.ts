import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { openPreface, test } from "./fixtures";

async function focusWindow(app: ElectronApplication, page: Page) {
    // On Windows a Playwright page and its guest can both report focus in a background window.
    const nativeWindow = await app.browserWindow(page);
    await nativeWindow.evaluate((win) => { win.show(); win.focus(); });
    await expect.poll(() => nativeWindow.evaluate((win) => win.isFocused()), {
        message: "Waiting for Electron to focus the requested window",
    }).toBe(true);
    return nativeWindow;
}

async function publicationEdge(reader: Page) {
    // An inset outline behind the opaque webview can pass a computed-style check.
    const { x, y } = await reader.locator("#publication_viewport").boundingBox();
    return reader.screenshot({ clip: { x: x + 12, y, width: 20, height: 2 } });
}

async function expectPublicationFocus(reader: Page, target: "publication" | "control" | "background") {
    await expect.poll(() => reader.locator("#publication_viewport").evaluate((viewport) => {
        const ring = getComputedStyle(viewport, "::after");
        return {
            webview: document.activeElement?.tagName === "WEBVIEW",
            marked: viewport.hasAttribute("data-publication-focus"),
            width: ring.borderTopWidth,
            style: ring.borderTopStyle,
            pointerEvents: ring.pointerEvents,
        };
    })).toMatchObject(target === "publication" ?
        { webview: true, marked: true, width: "2px", style: "solid", pointerEvents: "none" } :
        { webview: target === "background", marked: false, width: "0px" });
}

test("Tab and Shift+Tab show EPUB focus without Playwright focus emulation", async ({ reader, library, app }) => {
    // Emulation keeps document.hasFocus() true even when Electron transfers focus to the guest.
    const session = await reader.context().newCDPSession(reader);
    await session.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    const guest = await openPreface(reader, app);
    const readerWindow = await focusWindow(app, reader);
    const zen = reader.getByRole("button", { name: "Zen mode", exact: true });
    await zen.focus();
    await expect(zen).toBeFocused();
    await expectPublicationFocus(reader, "control");
    const edge = () => publicationEdge(reader);
    const unfocused = await edge();
    await reader.keyboard.press("Tab");
    await expectPublicationFocus(reader, "publication");
    await expect.poll(edge).not.toEqual(unfocused);
    const guestState = () => app.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript(
        "({focused: document.hasFocus(), links: document.querySelectorAll('a[href], area[href], [role=link]').length})"), guest);
    await expect.poll(guestState).toEqual({ focused: true, links: 0 });

    await reader.keyboard.press("Tab");
    await expect(reader.getByRole("button", { name: "Go backward", exact: true })).toBeFocused();
    await expectPublicationFocus(reader, "control");
    await expect.poll(edge).toEqual(unfocused);
    await reader.keyboard.press("Shift+Tab");
    await expectPublicationFocus(reader, "publication");
    await expect.poll(edge).not.toEqual(unfocused);
    await reader.keyboard.press("Shift+Tab");
    await expect(zen).toBeFocused();
    await expectPublicationFocus(reader, "control");

    await reader.keyboard.press("Tab");
    await expectPublicationFocus(reader, "publication");
    await expect.poll(edge).not.toEqual(unfocused);
    await focusWindow(app, library);
    await expect.poll(() => readerWindow.evaluate((win) => win.isFocused())).toBe(false);
    await expectPublicationFocus(reader, "background");
    await expect.poll(edge).toEqual(unfocused);
    await focusWindow(app, reader);
    await expectPublicationFocus(reader, "publication");
    await expect.poll(edge).not.toEqual(unfocused);
});

test("forced colors show the keyboard focus border across an EPUB chapter change", async ({ reader, library, app }) => {
    await reader.emulateMedia({ forcedColors: "active" });
    await openPreface(reader, app);
    // Exercise a real native blur even if Windows opened the reader behind the library.
    await focusWindow(app, reader);
    await focusWindow(app, library);
    await expectPublicationFocus(reader, "background");
    await focusWindow(app, reader);
    await expect.poll(() => reader.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
    const zen = reader.getByRole("button", { name: "Zen mode", exact: true });
    await zen.focus();
    await expectPublicationFocus(reader, "control");
    const edge = () => publicationEdge(reader);
    const unfocused = await edge();
    await reader.keyboard.press("Tab");
    await expectPublicationFocus(reader, "publication");
    await expect.poll(edge).not.toEqual(unfocused);
    const focused = await edge();

    await reader.keyboard.press("Control+PageDown");
    // The host updates the webview URL before the new chapter takes focus.
    await expect.poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .find((wc) => wc.getType() === "webview" && wc.getURL().includes("/pr01s02.xhtml") && !wc.isLoading())
        ?.executeJavaScript("document.hasFocus() && document.activeElement.matches('h2')"))).toBe(true);
    await expect(reader.locator("webview[src*='/pr01s02.xhtml']")).toBeFocused();
    await expectPublicationFocus(reader, "publication");
    await expect.poll(edge).toEqual(focused);
    await zen.focus();
    await expectPublicationFocus(reader, "control");
    await expect.poll(edge).not.toEqual(focused);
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
    await focusWindow(app, reader);
    await zen.press("Enter");
    await expect(exit).toBeFocused();
    await expect(exit).toHaveCSS("opacity", "1");
    await expect(exit).toHaveCSS("outline-style", "solid");
    await reader.keyboard.press("Tab");
    await expectPublicationFocus(reader, "publication");
    await expect(exit).toHaveCSS("opacity", "0");
    await reader.keyboard.press("Shift+Tab");
    await expect(exit).toBeFocused();
    await expect(exit).toHaveCSS("opacity", "1");
    await expectPublicationFocus(reader, "control");
    await reader.keyboard.press("Enter");
    await expect(zen).toBeFocused();

    await reader.keyboard.press("Tab");
    await expectPublicationFocus(reader, "publication");
    await reader.keyboard.press("Control+Shift+F11");
    await expect(exit).toBeAttached();
    await expectPublicationFocus(reader, "publication");
    await reader.keyboard.press("Control+Shift+F11");
    await expect(zen).toBeAttached();
    await expectPublicationFocus(reader, "publication");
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
    await expect(input).toHaveCSS("outline-style", "solid");
});
