import { expect, type ElectronApplication } from "@playwright/test";
import { enableScreenReader, openPreface, selectPreface, test } from "./fixtures";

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
                anchorInHeading: !!document.querySelector("#preface_h")?.contains(selection.anchorNode),
                focusInHeading: !!document.querySelector("#preface_h")?.contains(selection.focusNode),
                anchorOffset: selection.anchorOffset,
                focusOffset: selection.focusOffset,
                x: root.scrollLeft / root.clientWidth,
                y: root.scrollTop / root.clientHeight,
                visible: rect.height > 0 && rect.x >= 0 && rect.x < root.clientWidth &&
                    rect.y >= 0 && rect.bottom <= root.clientHeight,
            };
        })()`);
    }, chapter);
}

test("Enhanced accessibility keeps the EPUB selection focused through Shift+Arrow and scrollable reflow", { tag: "@screen-reader" }, async ({ app, library, reader }) => {
    const win = await app.browserWindow(reader);
    await win.evaluate(w => w.setContentSize(880, 550));
    await enableScreenReader(app, library, reader);
    const id = await openPreface(reader, app);
    const url = await app.evaluate(({ webContents }, guestId) => webContents.fromId(guestId)?.getURL(), id);
    expect(new URL(url).searchParams.get("r2_A11Y_SUPPORT_ENABLED")).toBe("true");
    await expect.poll(() => app.evaluate(({ webContents }, guestId) => webContents.fromId(guestId)?.executeJavaScript(
        "!document.documentElement.classList.contains('r2-css-paginated')"), id)).toBe(true);

    await reader.keyboard.press("F7");
    const state = () => chapterState(app);
    await expect.poll(state).toMatchObject({ focused: true, type: "Caret" });
    const heading = "Preface";
    await reader.keyboard.down("Shift");
    try {
        for (let i = 1; i <= heading.length; i++) {
            await reader.keyboard.press("ArrowRight");
            await expect.poll(state).toMatchObject({
                focused: true, visible: true, type: "Range", text: heading.slice(0, i),
                anchorInHeading: true, focusInHeading: true, anchorOffset: 0, focusOffset: i,
            });
        }
    } finally {
        await reader.keyboard.up("Shift");
    }
    await expect(reader.locator('[role="alert"][aria-live="assertive"][aria-relevant="all"]')).toBeEmpty();
    const feedback = reader.locator('span[aria-live="polite"][aria-atomic="true"]').filter({ hasText: /^Selected:/ });
    await expect(feedback).toHaveText("Selected: Preface");
    await reader.keyboard.press("Shift+ArrowLeft");
    await expect(feedback).toHaveText("Selected: Prefac");
    await reader.keyboard.press("Shift+ArrowRight");
    await expect(feedback).toHaveText("Selected: Preface");
    await reader.keyboard.press("Shift+PageDown");
    await expect.poll(state).toMatchObject({
        y: 1, focused: true, visible: true, type: "Range", text: expect.stringMatching(/^Preface Accessibility /),
    });
    const text = (await state()).text;
    // A delayed resize can run after the old first page has been laid out again.
    await app.evaluate(({ webContents }, guestId) => webContents.fromId(guestId).executeJavaScript(`
        document.documentElement.scrollTop = 0;
        window.dispatchEvent(new Event("resize"));
        window.dispatchEvent(new Event("resize"));
    `), id);
    await expect.poll(state).toMatchObject({ focused: true, visible: true, type: "Range", text });
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    const preview = await editor.locator("form p").first().innerText();
    expect(preview.replace(/\s+/g, " ").trim().slice(0, 100)).toBe(text.slice(0, 100));
});

for (const sameRange of [false, true]) {
    test(`a delayed annotation highlight preserves the ${sameRange ? "same" : "different"} range selected again`, async ({ app, reader }) => {
        const { selection } = await selectPreface(reader, app);
        await reader.keyboard.press("Alt+Shift+a");
        const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
        await editor.getByRole("textbox", { name: "Annotation note" }).fill("Keep the full heading");
        // Hold the real saved highlight until another selection is active in the same chapter.
        const pending = await reader.locator("webview").first().evaluateHandle((element) => {
            const view = element as Electron.WebviewTag;
            const send = view.send;
            let release: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });
            const state = { waiting: false, identified: false, drawn: false, release };
            view.send = async (channel, ...args) => {
                if (channel === "R2_EVENT_HIGHLIGHT_CREATE" && args[0].highlightDefinitions?.[0]?.group === "annotation") {
                    view.send = send;
                    state.waiting = true;
                    state.identified = !!args[0].highlightDefinitions[0].selectionGeneration;
                    await gate;
                    const receive = (event: Event) => {
                        const message = event as Electron.IpcMessageEvent;
                        if (message.channel === channel && message.args[1] === args[1]) {
                            view.removeEventListener("ipc-message", receive);
                            state.drawn = !!message.args[0].highlights?.[0];
                        }
                    };
                    view.addEventListener("ipc-message", receive);
                }
                return send.call(view, channel, ...args);
            };
            return state;
        });
        await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect.poll(() => pending.evaluate(state => state.waiting)).toBe(true);
        expect(await pending.evaluate(state => state.identified)).toBe(true);
        await expect(editor).toBeHidden();
        await expect.poll(() => reader.evaluate(() => document.activeElement?.tagName)).toBe("WEBVIEW");
        await expect.poll(selection).toMatchObject({ focused: true });
        const selected = sameRange ? "Preface" : "e";
        await app.evaluate(({ webContents }, offset) => webContents.getAllWebContents()
            .find(wc => wc.getType() === "webview" && wc.getURL().includes("/pr01.xhtml"))
            .executeJavaScript(`getSelection().collapse(document.getElementById("preface_h").firstChild, ${offset})`), sameRange ? 0 : 2);
        for (let i = 0; i < selected.length; i++) {
            await reader.keyboard.press("Shift+ArrowRight");
        }
        await expect.poll(selection).toMatchObject({ type: "Range", text: selected });
        await pending.evaluate(state => state.release());
        await expect.poll(() => pending.evaluate(state => state.drawn)).toBe(true);
        await pending.dispose();
        expect(await selection()).toMatchObject({ focused: true, type: "Range", text: selected });
        await reader.keyboard.press("Alt+Shift+a");
        await expect(editor.locator("form p").first()).toHaveText(selected);
    });
}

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

for (const scrollable of [false, true]) {
    test("F7 extends and reverses a selection across paragraphs and pages in " +
        (scrollable ? "scrolling mode" : "paginated mode"), async ({ app, reader }) => {
        const win = await app.browserWindow(reader);
        await win.evaluate(w => w.setContentSize(880, 550));
        if (scrollable) {
            await reader.getByRole("button", { name: "Reader settings" }).click();
            await reader.getByRole("tab", { name: "Display", exact: true }).click();
            const scroll = reader.getByRole("radio", { name: "Scrollable", exact: true });
            await scroll.press("Space");
            await expect(scroll).toBeChecked();
            await reader.keyboard.press("Escape");
            await expect(scroll).toBeHidden();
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
        const selected = (await state()).text;
        expect(selected).toContain("is a difficult concept to define");
        await reader.keyboard.press("Alt+Shift+a");
        const dialog = reader.getByRole("dialog", { name: "Annotation", exact: true });
        // The word under the caret can wrap differently. Compare the preview with the guest's actual range.
        const preview = await dialog.locator("form p").first().innerText();
        expect(preview.replace(/\s+/g, " ").trim().slice(0, 100)).toBe(selected.slice(0, 100));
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
    await reader.keyboard.press("Control+PageDown");
    const next = () => chapterState(app, "pr01s02.xhtml");
    await expect.poll(next).toMatchObject({ focused: true, type: "Caret", text: "" });
    await expect.poll(() => reader.evaluate(() => document.activeElement?.tagName)).toBe("WEBVIEW");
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
    await expect.poll(next).toMatchObject({ focused: true });
    await reader.keyboard.press("Control+PageUp");
    await expect.poll(() => chapterState(app)).toMatchObject({ focused: true, type: "Caret", text: "" });
    await expect.poll(() => reader.evaluate(() => document.activeElement?.tagName)).toBe("WEBVIEW");
    await reader.keyboard.press("Shift+ArrowRight");
    await expect.poll(() => chapterState(app)).toMatchObject({ type: "Range", text: expect.stringMatching(/^.$/) });
    await reader.keyboard.press("Shift+PageDown");
    await expect.poll(() => chapterState(app)).toMatchObject({
        type: "Range", text: expect.stringContaining("caution"),
    });
});
