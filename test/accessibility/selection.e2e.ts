import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { openPreface, selectPreface, test } from "./fixtures";

function chapterState(app: ElectronApplication, chapter = "pr01.xhtml") {
    return app.evaluate(({ webContents }, file) => {
        const guest = webContents.getAllWebContents().find(wc => wc.getType() === "webview" &&
            wc.getURL().includes("/" + file) && !wc.isLoading() && wc.caretBrowsingEnabled);
        return guest?.executeJavaScript(`(() => {
            const selection = document.getSelection();
            const endpoint = document.createRange();
            if (selection.focusNode) endpoint.setStart(selection.focusNode, selection.focusOffset);
            const rect = endpoint.getBoundingClientRect();
            const root = document.documentElement;
            return {
                focused: document.hasFocus(),
                type: selection.type,
                backward: !selection.isCollapsed && selection.getRangeAt(0).startContainer === selection.focusNode &&
                    selection.getRangeAt(0).startOffset === selection.focusOffset,
                text: selection.toString().replace(/\\s+/g, " ").trim(),
                x: root.scrollLeft / root.clientWidth,
                y: root.scrollTop / root.clientHeight,
                visible: rect.height > 0 && rect.x >= 0 && rect.x < root.clientWidth &&
                    rect.y >= 0 && rect.bottom <= root.clientHeight,
            };
        })()`);
    }, chapter);
}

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

test.describe("custom caret shortcut", () => {
    test.use({ caretShortcut: "Home" });

    test("Home toggles caret browsing both ways without leaving the publication", async ({ app, reader }) => {
        const id = await openPreface(reader, app);
        const enabled = () => app.evaluate(({ webContents }, guestId) => webContents.fromId(guestId)?.caretBrowsingEnabled, id);
        const selectedText = () => app.evaluate(({ webContents }, guestId) =>
            webContents.fromId(guestId)?.executeJavaScript("document.getSelection().toString()"), id);
        await reader.keyboard.press("Home");
        await expect.poll(enabled).toBe(true);
        await reader.keyboard.press("Shift+ArrowRight");
        await expect.poll(() => chapterState(app)).toMatchObject({ focused: true, text: "P" });
        // Toggling off with Home must not collapse the selection first.
        await reader.keyboard.press("Home");
        await expect.poll(enabled).toBe(false);
        await expect.poll(selectedText).toBe("P");
        await expect(reader.locator("webview[src*='/pr01.xhtml']")).toBeFocused();
        await reader.keyboard.press("Alt+Shift+a");
        const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
        await expect(editor.getByText("P", { exact: true })).toBeVisible();
        await reader.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
        await expect(editor).toBeHidden();
        // Shift+Home extends the selection; releasing Shift before Home
        // must not turn it into a plain Home toggle.
        await reader.keyboard.press("Home");
        await expect.poll(enabled).toBe(true);
        await reader.keyboard.down("Shift");
        await reader.keyboard.down("Home");
        await reader.keyboard.up("Shift");
        await reader.keyboard.up("Home");
        await expect.poll(enabled).toBe(true);
        await reader.keyboard.press("Home");
        await expect.poll(enabled).toBe(false);
        // Same release order with caret browsing off must not switch it on.
        await reader.keyboard.down("Shift");
        await reader.keyboard.down("Home");
        await reader.keyboard.up("Shift");
        await reader.keyboard.up("Home");
        await expect.poll(enabled).toBe(false);
    });
});

test("F7 allows native backward word selection and keeps editing shortcuts inside the annotation editor", async ({ app, reader }) => {
    const { enabled } = await selectPreface(reader, app);
    await reader.keyboard.press("ArrowRight");
    await expect.poll(() => chapterState(app)).toMatchObject({ focused: true, type: "Caret", text: "" });
    const byWord = process.platform === "darwin" ? "Alt" : "Control";
    await reader.keyboard.press(`${byWord}+Shift+ArrowLeft`);
    await expect.poll(() => chapterState(app)).toMatchObject({ focused: true, type: "Range", backward: true, text: "Preface" });
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(editor.getByText("Preface", { exact: true })).toBeVisible();
    const note = editor.getByRole("textbox", { name: "Annotation note" });
    await note.fill("Old note");
    await note.press("ControlOrMeta+a");
    await reader.keyboard.type("Opening note");
    await reader.keyboard.press(`${byWord}+Shift+ArrowLeft`);
    await reader.keyboard.type("remark");
    await expect(note).toBeFocused();
    await expect(note).toHaveValue("Opening remark");
    await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect.poll(() => chapterState(app)).toMatchObject({ focused: true });
    await reader.keyboard.press("Control+PageDown");
    await expect.poll(() => chapterState(app, "pr01s02.xhtml")).toMatchObject({ focused: true, type: "Caret", text: "" });
    await reader.keyboard.press("F7");
    await expect.poll(enabled).toBe(false);
    await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
    await reader.getByRole("tab", { name: "Annotations", exact: true }).press("Enter");
    const rows = reader.getByRole("tabpanel", { name: "Annotations" }).locator("ol > li");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Opening remark");
});

async function enableScrolling(reader: Page) {
    await reader.getByRole("button", { name: "Reader settings" }).click();
    await reader.getByRole("tab", { name: "Display", exact: true }).click();
    const scroll = reader.getByRole("radio", { name: "Scrollable", exact: true });
    await scroll.press("Space");
    await expect(scroll).toBeChecked();
    await reader.keyboard.press("Escape");
    await expect(scroll).toBeHidden();
}

test("Ctrl+Shift+F10 reveals the moving end of a selection in scrolling mode", async ({ app, reader }) => {
    const win = await app.browserWindow(reader);
    await win.evaluate(w => w.setContentSize(880, 550));
    await enableScrolling(reader);
    await selectPreface(reader, app);
    await reader.keyboard.press("Shift+PageDown");
    const state = () => chapterState(app);
    await expect.poll(state).toMatchObject({ y: 1, visible: true, type: "Range" });
    const { text } = await state();

    // Start at the anchor so the assertion must wait for the delayed focus request.
    const view = reader.locator("webview[src*='/pr01.xhtml']");
    await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript("document.documentElement.scrollTop = 0"));
    await expect.poll(state).toMatchObject({ visible: false });
    await reader.keyboard.press("Control+Shift+F10");
    await expect(view).toBeFocused();
    await expect.poll(state).toMatchObject({ visible: true, focused: true, type: "Range", text });
});

for (const scrollable of [false, true]) {
    test("F7 extends and reverses a selection across paragraphs and pages in " +
        (scrollable ? "scrolling mode" : "paginated mode"), async ({ app, reader }) => {
        const win = await app.browserWindow(reader);
        await win.evaluate(w => w.setContentSize(880, 550));
        if (scrollable) {
            await enableScrolling(reader);
        }
        await selectPreface(reader, app);
        const state = () => chapterState(app);
        const next = scrollable ? { x: 0, y: 1 } : { x: 1, y: 0 };
        await reader.keyboard.press("Shift+PageDown");
        await expect.poll(state).toMatchObject({
            ...next, visible: true, type: "Range", text: expect.stringMatching(/^Preface Accessibility .*But although/),
        });
        if (!scrollable) {
            const selectedText = (await state()).text;
            // Reproduce a late layout pass with the viewport reset to the original heading.
            await reader.locator("webview").first().evaluate(element => (element as Electron.WebviewTag).executeJavaScript(`
                document.documentElement.scrollLeft = 0;
                window.dispatchEvent(new Event("resize"));
                window.dispatchEvent(new Event("resize"));
            `));
            await expect.poll(state).toMatchObject({
                ...next, visible: true, focused: true, type: "Range", text: selectedText,
            });
        }
        await reader.keyboard.press("Shift+PageUp");
        await expect.poll(state).toMatchObject({ x: 0, y: 0, focused: true });
        await reader.keyboard.press("PageDown");
        await expect.poll(state).toMatchObject({ ...next, visible: true, type: "Caret" });
        await reader.keyboard.press("Shift+PageUp");
        await expect.poll(state).toMatchObject({
            x: 0, y: 0, type: "Range", text: expect.stringContaining("But although"),
        });
        await reader.keyboard.press("Shift+ArrowLeft");
        // The hit-tested column depends on the layout. Compare against the actual moving endpoint.
        const selected = (await state()).text;
        expect(selected).toMatch(/difficult concept .*But although/);
        await reader.keyboard.press("Alt+Shift+a");
        const dialog = reader.getByRole("dialog", { name: "Annotation", exact: true });
        await expect(dialog.locator("form p").first()).toContainText(selected.slice(0, 100));
        await dialog.getByRole("textbox", { name: "Annotation note" }).fill("Across paragraphs");
        await dialog.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect(dialog).toBeHidden();
        await expect.poll(state).toMatchObject({ focused: true });
        await reader.getByRole("button", { name: "Navigation", exact: true }).click();
        await reader.getByRole("tab", { name: "Annotations", exact: true }).click();
        await expect(reader.getByRole("tabpanel", { name: "Annotations" })).toContainText("Across paragraphs");
    });
}

test("F7 keeps the moving end of a selection on a whole page while crossing a column", async ({ app, reader }) => {
    const win = await app.browserWindow(reader);
    await win.evaluate(w => w.setContentSize(880, 550));
    await selectPreface(reader, app);
    for (let i = 0; i < 16; i++) {
        await reader.keyboard.press("Shift+ArrowDown");
    }
    const state = () => chapterState(app);
    await expect.poll(state).toMatchObject({
        x: 1, visible: true, type: "Range", text: expect.stringMatching(/^Preface Accessibility .*But although/),
    });
    const selectedText = (await state()).text;
    // Replay a late focus event at the original heading with the viewport back on the anchor.
    await reader.locator("webview").first().evaluate(element => (element as Electron.WebviewTag).executeJavaScript(`
        document.documentElement.scrollLeft = 0;
        document.getElementById("preface_h").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    `));
    await expect.poll(state).toMatchObject({ x: 1, visible: true, focused: true, type: "Range", text: selectedText });
    for (let i = 0; i < 12; i++) {
        await reader.keyboard.press("Shift+ArrowUp");
    }
    await expect.poll(state).toMatchObject({
        x: 0, visible: true, type: "Range", text: expect.stringMatching(/^Preface Accessibility/),
    });
    await reader.keyboard.press("Control+Period");
    await expect.poll(state).toMatchObject({ x: 1, type: "Caret", text: "" });
    await reader.keyboard.press("Shift+ArrowRight");
    await expect.poll(state).toMatchObject({ x: 1, type: "Range", visible: true });
});

test("F7 stays on across chapter changes without carrying the previous annotation target", async ({ app, reader }) => {
    await selectPreface(reader, app);
    // Releasing Control before PageDown must not drop the chapter shortcut.
    await reader.keyboard.down("Control");
    await reader.keyboard.down("PageDown");
    await reader.keyboard.up("Control");
    await reader.keyboard.up("PageDown");
    const next = () => chapterState(app, "pr01s02.xhtml");
    await expect.poll(next).toMatchObject({ focused: true, type: "Caret", text: "" });
    await expect(reader.locator("webview[src*='/pr01s02.xhtml']")).toBeFocused();
    await reader.keyboard.press("Alt+Shift+a");
    await expect(reader.getByRole("button").getByText("Select text before creating an annotation.", { exact: true })).toBeVisible();
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(editor).toBeHidden();
    for (let i = 0; i < 5; i++) {
        await reader.keyboard.press("Shift+ArrowRight");
    }
    await reader.keyboard.press("Alt+Shift+a");
    await expect(editor.getByText("Using", { exact: true })).toBeVisible();
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(reader.locator("webview[src*='/pr01s02.xhtml']")).toBeFocused();
    await reader.keyboard.press("Control+PageUp");
    await expect.poll(() => chapterState(app)).toMatchObject({ focused: true, type: "Caret", text: "" });
    await reader.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => chapterState(app)).toMatchObject({ type: "Range", text: expect.stringMatching(/^.$/) });
    await reader.keyboard.press("Shift+PageDown");
    await expect.poll(() => chapterState(app)).toMatchObject({
        type: "Range", text: expect.stringContaining("caution"),
    });
});

test("rapid chapter navigation after cancelling an annotation keeps Shift+Arrow in the publication", async ({ app, reader }) => {
    await selectPreface(reader, app);
    await reader.keyboard.press("Control+PageDown");
    const next = () => chapterState(app, "pr01s02.xhtml");
    await expect.poll(next).toMatchObject({ focused: true, type: "Caret", text: "" });
    await expect(reader.locator("webview[src*='/pr01s02.xhtml']")).toBeFocused();
    await reader.keyboard.press("Shift+ArrowRight");
    await expect.poll(next).toMatchObject({ text: "U" });
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(editor.locator("form p").first()).toHaveText("U");
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    // Navigate before the editor's delayed focus restoration can run.
    await reader.keyboard.press("Control+PageUp");
    await expect.poll(() => chapterState(app)).toMatchObject({ focused: true, type: "Caret", text: "" });
    await expect(reader.locator("webview[src*='/pr01.xhtml']")).toBeFocused();
    await reader.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => chapterState(app)).toMatchObject({ type: "Range", text: "C" });
});

test("a pointer can replace a keyboard selection and Shift can shorten it again", async ({ app, reader }) => {
    const { selection } = await selectPreface(reader, app);
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await reader.keyboard.press("ArrowRight");
    await expect.poll(selection).toMatchObject({ type: "Caret", focused: true });
    await app.evaluate(async ({ webContents }) => {
        const guest = webContents.getAllWebContents().find(wc => wc.getType() === "webview" && wc.getURL().includes("/pr01.xhtml"));
        const point = await guest.executeJavaScript(`(() => {
            const range = document.createRange();
            range.selectNodeContents(document.getElementById("preface_h"));
            const r = range.getBoundingClientRect();
            return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        })()`);
        for (const clickCount of [1, 2]) {
            guest.sendInputEvent({ type: "mouseDown", ...point, button: "left", clickCount });
            guest.sendInputEvent({ type: "mouseUp", ...point, button: "left", clickCount });
        }
    });
    await expect.poll(selection).toMatchObject({ text: "Preface" });
    await reader.keyboard.press("Shift+ArrowLeft");
    await expect.poll(selection).toMatchObject({ text: "Prefac" });
    await reader.keyboard.press("Alt+Shift+a");
    await expect(editor.locator("form p").first()).toHaveText("Prefac");
});

test("reopening restores the chapter and optimized keyboard selection updates the live region", async ({ app, reader, library }) => {
    await selectPreface(reader, app);
    await reader.keyboard.press("Control+PageDown");
    const next = reader.locator("webview[src*='/pr01s02.xhtml']");
    await expect(next).toBeVisible();
    await expect.poll(() => chapterState(app, "pr01s02.xhtml")).toMatchObject({ type: "Caret", focused: true });
    await reader.keyboard.press("Shift+End");
    await expect.poll(() => chapterState(app, "pr01s02.xhtml")).toMatchObject({ text: expect.stringContaining("Using") });
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(editor.locator("form p").first()).toContainText("Using");
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await app.evaluate(({ app }) => app.setAccessibilitySupportFeatures([
        "nativeAPIs", "webContents", "inlineTextBoxes", "extendedProperties", "screenReader", "html",
    ]));
    const invite = library.getByRole("alert").filter({ hasText: "Optimize for screen reader" });
    await invite.getByRole("link", { name: "Yes", exact: true }).press("Enter");
    await expect(invite).toBeHidden();
    const opened = app.waitForEvent("window");
    await library.getByRole("main").getByText("Accessible EPUB 3", { exact: true }).first().click();
    const reopened = await opened;
    await expect(reopened.locator("webview[src*='/pr01s02.xhtml']")).toBeVisible();
    const { selection } = await selectPreface(reopened, app);
    const live = reopened.locator("[aria-live='polite']").filter({ hasText: "Selected:" });
    await expect(live).toHaveText("Selected: Preface");
    await reopened.keyboard.press("Shift+ArrowLeft");
    await expect.poll(selection).toMatchObject({ text: "Prefac" });
    await expect(live).toHaveText("Selected: Prefac");
    await reopened.keyboard.down("Shift");
    await reopened.keyboard.down("ArrowRight");
    await reopened.keyboard.up("Shift");
    await reopened.keyboard.up("ArrowRight");
    await expect.poll(selection).toMatchObject({ text: "Preface" });
    await expect(live).toHaveText("Selected: Preface");
    await reopened.keyboard.press("Alt+Shift+q");
    await expect.poll(selection).toMatchObject({ text: "", focused: true });
    await expect(live).toHaveCount(0);
    await reopened.keyboard.press("Home");
    await reopened.keyboard.press("Shift+End");
    await expect.poll(selection).toMatchObject({ text: "Preface" });
    await expect(live).toHaveText("Selected: Preface");
    await reopened.keyboard.press("Alt+Shift+a");
    const reopenedEditor = reopened.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(reopenedEditor.locator("form p").first()).toHaveText("Preface");
    await reopenedEditor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    const view = reopened.locator("webview[src*='/pr01.xhtml']");
    await expect(view).toBeFocused();
    await expect.poll(selection).toMatchObject({ focused: true });
    await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const heading = document.getElementById("preface_h");
        heading.textContent = "A & B: 1 < 2";
        getSelection().collapse(heading.firstChild, 0);
    })()`));
    await reopened.keyboard.press("Shift+End");
    await expect.poll(selection).toMatchObject({ text: "A & B: 1 < 2" });
    await expect(live).toHaveText("Selected: A & B: 1 < 2");
});
