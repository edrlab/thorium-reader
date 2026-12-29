import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { openPreface, test } from "./fixtures";

async function selectHeading(reader: Page, app: ElectronApplication) {
    await openPreface(reader, app);
    const view = reader.locator("webview[src*='/pr01.xhtml']");
    const selection = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
        "({focused: document.hasFocus(), type: getSelection().type, text: getSelection().toString().trim()})"));
    const select = async (start: number, end: number) => {
        const reported = await view.evaluateHandle(el => {
            let text: string | undefined;
            const receive = (event: Event) => {
                const { channel, args } = event as Electron.IpcMessageEvent;
                if (channel === "R2_EVENT_READING_LOCATION" && args[0].selectionInfo) {
                    text = args[0].selectionInfo.cleanText;
                    el.removeEventListener("ipc-message", receive);
                }
            };
            el.addEventListener("ipc-message", receive);
            return () => text;
        });
        await view.evaluate((el, offsets) => (el as Electron.WebviewTag).executeJavaScript(`(() => {
            const node = document.getElementById("preface_h").firstChild;
            getSelection().collapse(node, ${offsets.start});
            getSelection().extend(node, ${offsets.end});
        })()`), { start, end });
        await expect.poll(() => reported.evaluate(read => read())).toBe("Preface".slice(start, end));
        await reported.dispose();
    };
    await select(0, 7);
    return { select, selection, view };
}

for (const sameRange of [false, true]) {
    test(`delayed annotation cleanup and drawing preserve the ${sameRange ? "same" : "different"} range selected again`, async ({ app, reader }) => {
        const { selection, select } = await selectHeading(reader, app);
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
        await select(sameRange ? 0 : 2, sameRange ? 7 : 3);
        await expect.poll(selection).toMatchObject({ type: "Range", text: selected });
        await pending.evaluate(state => state.release());
        await expect.poll(() => pending.evaluate(state => state.drawn)).toBe(true);
        await pending.dispose();
        expect(await selection()).toMatchObject({ focused: true, type: "Range", text: selected });
        await reader.keyboard.press("Alt+Shift+a");
        await expect(editor.locator("form p").first()).toHaveText(selected);
    });
}

test("a new location report for the same range does not invalidate the open annotation", async ({ app, reader }) => {
    const { view, selection } = await selectHeading(reader, app);
    const pending = await view.evaluateHandle(element => {
        const state = { text: "", held: undefined as Event | undefined, deliver: () => element.dispatchEvent(state.held) };
        const receive = (event: Event) => {
            const message = event as Electron.IpcMessageEvent;
            if (message.channel === "R2_EVENT_READING_LOCATION" && message.args[0].selectionInfo) {
                event.stopImmediatePropagation();
                state.held = event;
                state.text = message.args[0].selectionInfo?.cleanText;
                element.removeEventListener("ipc-message", receive, true);
            }
        };
        element.addEventListener("ipc-message", receive, true);
        return state;
    });
    await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
        "document.dispatchEvent(new Event('selectionchange'))"));
    await expect.poll(() => pending.evaluate(state => state.text)).toBe("Preface");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await reader.keyboard.press("Alt+Shift+a");
    await expect(editor.locator("form p").first()).toHaveText("Preface");
    // The report advances the location ID while the editor still references the original selection.
    await pending.evaluate(state => state.deliver());
    await pending.dispose();
    await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect.poll(selection).toMatchObject({ focused: true, text: "" });
    await expect.poll(() => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
        "document.querySelectorAll('.R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]').length"))).toBe(1);
});

test("keyboard Save respects focus moved to Navigation while the annotation closes", async ({ app, reader }) => {
    await selectHeading(reader, app);
    const navigation = await reader.getByRole("button", { name: "Navigation", exact: true }).elementHandle();
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    const save = editor.getByRole("button", { name: "Save", exact: true });
    // Move focus inside the 200 ms restoration window, independent of Playwright round trips.
    const result = await save.evaluateHandle((button, target) => {
        const state = { focused: false, settled: false };
        button.addEventListener("keydown", () => {
            setTimeout(() => {
                target.focus();
                state.focused = document.activeElement === target;
            }, 100);
            setTimeout(() => { state.settled = true; }, 400);
        }, { capture: true, once: true });
        return state;
    }, navigation);
    await save.press("Enter");
    await expect(editor).toBeHidden();
    await expect.poll(() => result.jsonValue()).toEqual({ focused: true, settled: true });
    await result.dispose();
    await navigation.dispose();
    await expect(reader.getByRole("button", { name: "Navigation", exact: true })).toBeFocused();
});

for (const selected of ["P", "Prefac"]) {
    test(`a keyboard bookmark at P ${selected === "P" ? "clears P" : "preserves Prefac"} and keeps the EPUB focused`, async ({ app, reader }) => {
        const { selection, view, select } = await selectHeading(reader, app);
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
        await select(0, selected.length);
        await expect.poll(() => reports.evaluate(state => state.selected)).toBe(selected);
        await reader.keyboard.press("Control+b");
        await expect.poll(() => reports.evaluate(state => state.bookmark)).toBe("P");
        await reports.dispose();
        await expect.poll(selection).toMatchObject({ focused: true, text: selected === "P" ? "" : selected });
    });
}

test("quick annotation clears the saved range without opening the editor or leaving the EPUB", async ({ app, reader }) => {
    const { selection, view } = await selectHeading(reader, app);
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
