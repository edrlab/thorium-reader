import { expect, type ElectronApplication } from "@playwright/test";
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
        await reader.keyboard.press("Home");
        await expect.poll(enabled).toBe(true);
        await reader.keyboard.press("Shift+ArrowRight");
        await expect.poll(() => chapterState(app)).toMatchObject({ focused: true, text: "P" });
        await reader.keyboard.press("Home");
        await expect.poll(enabled).toBe(false);
        await expect(reader.locator("webview[src*='/pr01.xhtml']")).toBeFocused();
    });
});

for (const sameRange of [false, true]) {
    test(`delayed annotation cleanup and drawing preserve the ${sameRange ? "same" : "different"} range selected again`, async ({ app, reader }) => {
        const { selection } = await selectPreface(reader, app);
        await reader.keyboard.press("Alt+Shift+a");
        const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
        await editor.getByRole("textbox", { name: "Annotation note" }).fill("Keep the full heading");
        // Either command can arrive first. Deliver cleanup after reselection, then
        // use the matching highlight reply as a barrier for both guest handlers.
        const pending = await reader.locator("webview").first().evaluateHandle((element) => {
            const view = element as Electron.WebviewTag;
            const send = view.send;
            let release: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });
            let sent: () => void;
            const cleanupSent = new Promise<void>(resolve => { sent = resolve; });
            const state = { cleanup: false, render: false, drawn: false, release };
            view.send = async (channel, ...args) => {
                if (channel === "R2_EVENT_CLEAR_SELECTION_IF_CURRENT") {
                    state.cleanup = !!args[0].selectionGeneration && !!args[0].documentInstanceId && !!args[0].rangeInfo;
                    await gate;
                    await send.call(view, channel, ...args);
                    sent();
                    return;
                }
                if (channel === "R2_EVENT_HIGHLIGHT_CREATE" && args[0].highlightDefinitions?.[0]?.group === "annotation") {
                    state.render = !("selectionGeneration" in args[0].highlightDefinitions[0]);
                    await cleanupSent;
                    view.send = send;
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
        await expect.poll(() => pending.evaluate(state => state.cleanup && state.render)).toBe(true);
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
    await reader.keyboard.press("Control+PageDown");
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

test("a delayed scroll preserves the focused keyboard selection and annotation target", async ({ app, reader }) => {
    const win = await app.browserWindow(reader);
    await win.evaluate(w => w.setContentSize(880, 550));
    await selectPreface(reader, app);
    const view = reader.locator("webview[src*='/pr01.xhtml']");
    const pending = await view.evaluateHandle(element => {
        const state = { text: "", held: undefined as Event | undefined, deliver: () => element.dispatchEvent(state.held) };
        const receive = (event: Event) => {
            const message = event as Electron.IpcMessageEvent;
            if (message.channel === "R2_EVENT_READING_LOCATION" && !message.args[0].userInteract) {
                event.stopImmediatePropagation();
                state.held = event;
                state.text = message.args[0].selectionInfo?.cleanText;
                element.removeEventListener("ipc-message", receive, true);
            }
        };
        element.addEventListener("ipc-message", receive, true);
        return state;
    });
    await reader.keyboard.press("Shift+PageDown");
    await expect.poll(() => chapterState(app)).toMatchObject({ x: 1, focused: true, visible: true, type: "Range" });
    const text = (await chapterState(app)).text;
    await expect.poll(() => pending.evaluate(state => state.text)).toBe(text);
    await expect.poll(() => chapterState(app)).toMatchObject({ text, x: 1, visible: true, focused: true });
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await reader.keyboard.press("Alt+Shift+a");
    await expect(editor.locator("form p").first()).toContainText(text.slice(0, 100));
    // The scroll advances the location ID while the editor still references the original selection.
    await pending.evaluate(state => state.deliver());
    await pending.dispose();
    await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect.poll(() => chapterState(app)).toMatchObject({ focused: true, text: "" });
    await expect.poll(() => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
        "document.querySelectorAll('.R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]').length"))).toBe(1);
});

test("keyboard Save respects focus moved to Navigation while the annotation closes", async ({ app, reader }) => {
    await selectPreface(reader, app);
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    const save = editor.getByRole("button", { name: "Save", exact: true });
    // Move focus inside the 200 ms restoration window, independent of Playwright round trips.
    const result = await save.evaluateHandle(button => {
        const state = { focused: false, settled: false };
        button.addEventListener("keydown", () => {
            setTimeout(() => {
                const navigation = document.querySelector<HTMLElement>("[data-reader-navigation-trigger]");
                navigation.focus();
                state.focused = document.activeElement === navigation;
            }, 100);
            setTimeout(() => { state.settled = true; }, 400);
        }, { capture: true, once: true });
        return state;
    });
    await save.press("Enter");
    await expect(editor).toBeHidden();
    await expect.poll(() => result.jsonValue()).toEqual({ focused: true, settled: true });
    await result.dispose();
    await expect(reader.getByRole("button", { name: "Navigation", exact: true })).toBeFocused();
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
    await expect.poll(selection).toMatchObject({ focused: true });
    const view = reopened.locator("webview[src*='/pr01.xhtml']");
    await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const heading = document.getElementById("preface_h");
        heading.textContent = "A & B: 1 < 2";
        getSelection().collapse(heading.firstChild, 0);
    })()`));
    await reopened.keyboard.press("Shift+End");
    await expect.poll(selection).toMatchObject({ text: "A & B: 1 < 2" });
    await expect(live).toHaveText("Selected: A & B: 1 < 2");
});

for (const selected of ["P", "Prefac"]) {
    test(`a keyboard bookmark at P ${selected === "P" ? "clears P" : "preserves Prefac"} and keeps the EPUB focused`, async ({ app, reader }) => {
        const { selection } = await selectPreface(reader, app);
        const view = reader.locator("webview[src*='/pr01.xhtml']");
        // Navigation left the bookmark anchor at the heading's first character.
        // Extending the selection past it must not give the bookmark ownership.
        const reports = await view.evaluateHandle(el => {
            const state = { selected: "", bookmark: "" };
            el.addEventListener("ipc-message", event => {
                const { channel, args } = event as Electron.IpcMessageEvent;
                if (channel === "R2_EVENT_READING_LOCATION") state.selected = args[0].selectionInfo?.cleanText;
                if (channel === "R2_EVENT_HIGHLIGHT_CREATE") state.bookmark = args[0].highlightDefinitions?.[0]?.selectionInfo?.cleanText;
            });
            return state;
        });
        for (let i = selected.length; i < "Preface".length; i++) await reader.keyboard.press("Shift+ArrowLeft");
        await expect.poll(() => reports.evaluate(state => state.selected)).toBe(selected);
        await reader.keyboard.press("Control+b");
        await expect.poll(() => reports.evaluate(state => state.bookmark)).toBe("P");
        await reports.dispose();
        await expect.poll(selection).toMatchObject({ focused: true, text: selected === "P" ? "" : selected });
    });
}

test("quick annotation clears the saved range without opening the editor or leaving the EPUB", async ({ app, reader }) => {
    const { selection } = await selectPreface(reader, app);
    const view = reader.locator("webview[src*='/pr01.xhtml']");
    // A successful insert must clear A even while its highlight cannot render.
    const pending = await view.evaluateHandle(element => {
        const guest = element as Electron.WebviewTag;
        const send = guest.send;
        let release: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const state = { waiting: false, release };
        guest.send = async (channel, ...args) => {
            if (channel === "R2_EVENT_HIGHLIGHT_CREATE" && args[0].highlightDefinitions?.[0]?.group === "annotation") {
                guest.send = send;
                state.waiting = true;
                await gate;
            }
            return send.call(guest, channel, ...args);
        };
        return state;
    });
    await reader.keyboard.press("Alt+Shift+q");
    await expect.poll(() => pending.evaluate(state => state.waiting)).toBe(true);
    await expect.poll(selection).toMatchObject({ focused: true, text: "" });
    await pending.evaluate(state => state.release());
    await pending.dispose();
    await expect.poll(() => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
        "document.querySelectorAll('.R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]').length"))).toBe(1);
    await expect(reader.getByRole("dialog", { name: "Annotation", exact: true })).toBeHidden();
    await expect.poll(selection).toMatchObject({ focused: true, text: "" });
});
