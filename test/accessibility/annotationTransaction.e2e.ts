import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { noteStore, openPreface, test } from "./fixtures";

async function selectHeading(reader: Page, app: ElectronApplication) {
    await openPreface(reader, app);
    const view = reader.locator("webview[src*='/pr01.xhtml']");
    const selection = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
        "({focused: document.hasFocus(), type: getSelection().type, text: getSelection().toString().trim()})"));
    const highlights = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
        "document.querySelectorAll('.R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]').length"));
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
    return { select, selection, view, highlights };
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
    const { view, selection, highlights } = await selectHeading(reader, app);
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
    await expect.poll(highlights).toBe(1);
});

test("a deferred Escape from the previous annotation cannot dismiss a new draft", async ({ app, reader }) => {
    const { selection } = await selectHeading(reader, app);
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    const note = editor.getByRole("textbox", { name: "Annotation note" });
    await reader.keyboard.press("Alt+Shift+a");
    await note.fill("First draft");

    // Hold the popover's deferred close while Cancel takes the immediate path.
    const pending = await reader.evaluateHandle(() => {
        const schedule = window.setTimeout;
        const callbacks: Array<() => void> = [];
        window.setTimeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
            if (delay === 1 && typeof callback === "function") {
                callbacks.push(() => callback(...args));
                return 0;
            }
            return schedule(callback, delay, ...args);
        }) as typeof window.setTimeout;
        return {
            resume: () => { window.setTimeout = schedule; return callbacks.length; },
            release: () => callbacks.forEach(callback => callback()),
        };
    });
    await reader.keyboard.press("Escape");
    expect(await pending.evaluate(state => state.resume())).toBeGreaterThan(0);
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect.poll(selection).toMatchObject({ focused: true, text: "Preface" });
    await reader.keyboard.press("Alt+Shift+a");
    await expect(note).toHaveValue("");
    await note.fill("Second draft");
    await pending.evaluate(state => state.release());
    await pending.dispose();
    await expect(note).toBeFocused();
    await expect(note).toHaveValue("Second draft");
    await expect(editor.locator("form p").first()).toHaveText("Preface");
    await reader.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    await expect.poll(selection).toMatchObject({ focused: true, text: "Preface" });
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

async function holdInsertResults(app: ElectronApplication, reader: Page) {
    const win = await app.browserWindow(reader);
    return win.evaluateHandle(({ webContents }: Electron.BrowserWindow) => {
        const send = webContents.send;
        const replies: Array<() => void> = [];
        const outcomes: string[] = [];
        const selectors = { broadcast: [] as unknown[], acknowledgement: [] as unknown[] };
        webContents.send = (channel, ...args) => {
            const action = channel === "SYNC" && args[0]?.payload?.action;
            if (action?.type === "READER_NOTE_ADD_UPDATE" && action.payload.committed) {
                selectors.broadcast = action.payload.newNote.readiumAnnotation?.export?.selector ?? [];
            }
            if (action?.type === "READER_NOTE_INSERT_RESULT") {
                outcomes.push(action.payload.outcome);
                selectors.acknowledgement = action.payload.note?.readiumAnnotation?.export?.selector ?? [];
                replies.push(() => send.call(webContents, channel, ...args));
                return;
            }
            send.call(webContents, channel, ...args);
        };
        return {
            outcomes, selectors,
            release: (skip = 0) => {
                webContents.send = send;
                for (const reply of replies.slice(skip).reverse()) reply();
            },
        };
    });
}

test("repeating Quick Annotation during a save creates one note until the same text is selected again", async ({ app, reader }) => {
    const { select, selection } = await selectHeading(reader, app);
    // Let SQLite insert the notes, but keep the first selection live until both shortcuts have run.
    const pending = await holdInsertResults(app, reader);
    await reader.keyboard.press("Alt+Shift+q");
    await expect.poll(() => pending.evaluate(state => state.outcomes)).toEqual(["inserted"]);
    await reader.keyboard.press("Alt+Shift+q");
    expect(await selection()).toMatchObject({ focused: true, text: "Preface" });

    await select(0, 7);
    await reader.keyboard.press("Alt+Shift+q");
    await expect.poll(() => pending.evaluate(state => state.outcomes)).toEqual(["inserted", "inserted"]);
    await pending.evaluate(state => state.release());
    await pending.dispose();
    await expect.poll(selection).toMatchObject({ focused: true, text: "" });
    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    await reader.getByRole("tab", { name: "Annotations", exact: true }).click();
    const notes = reader.getByRole("tabpanel", { name: "Annotations" }).locator("ol > li");
    await expect(notes).toHaveCount(2);
    await expect(notes).toContainText(["Preface", "Preface"]);
});

for (const action of ["Retry", "Discard"]) {
    test(`keyboard ${action} for a failed annotation preserves the next editor and its selection`, async ({ app, reader }) => {
        const { select, selection, highlights } = await selectHeading(reader, app);
        const store = noteStore(app);
        const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
        const comment = editor.getByRole("textbox", { name: "Annotation note" });
        const save = editor.getByRole("button", { name: "Save", exact: true });
        await store.blockInserts();
        const pending = await holdInsertResults(app, reader);
        await reader.keyboard.press("Alt+Shift+a");
        await comment.fill("First draft");
        await save.press("Enter");
        await expect.poll(() => pending.evaluate(state => state.outcomes)).toEqual(["failed"]);
        await expect(editor).toBeHidden();
        await expect.poll(selection).toMatchObject({ focused: true, text: "Preface" });
        await store.allowInserts();

        await select(2, 3);
        await reader.keyboard.press("Alt+Shift+a");
        await comment.fill("Second draft");
        await pending.evaluate(state => state.release());
        await pending.dispose();
        const alert = editor.getByRole("alert").filter({ hasText: "The annotation could not be saved." });
        await expect(alert).toContainText("Preface");
        await expect(alert).toContainText("First draft");
        await expect(comment).toBeFocused();
        expect(await highlights()).toBe(0);
        expect(await store.annotations()).toEqual([]);

        await alert.getByRole("button", { name: action, exact: true }).press("Enter");
        await expect(alert).toBeHidden();
        await expect.poll(highlights).toBe(action === "Retry" ? 1 : 0);
        await expect(comment).toBeFocused();
        await expect(comment).toHaveValue("Second draft");
        await expect(editor.locator("form p").first()).toHaveText("e");
        expect(await selection()).toMatchObject({ text: "e" });
        await save.press("Enter");
        await expect.poll(selection).toMatchObject({ focused: true, text: "" });
        expect((await store.annotations()).map(row => row.comment)).toEqual(
            action === "Retry" ? ["First draft", "Second draft"] : ["Second draft"]);
    });
}

test("keyboard Discard returns focus to the publication in Zen mode", async ({ app, reader }) => {
    await selectHeading(reader, app);
    const store = noteStore(app);
    await store.blockInserts();
    await reader.keyboard.press("Alt+Shift+q");
    const alert = reader.getByRole("alert").filter({ hasText: "The annotation could not be saved." });
    await expect(alert).toContainText("Preface");
    await reader.keyboard.press("Control+Shift+F11");
    await expect(reader.getByRole("button", { name: "Exit Zen mode" })).toBeVisible();
    await alert.getByRole("button", { name: "Discard", exact: true }).press("Enter");
    await expect(alert).toBeHidden();
    await expect(reader.locator("#main-content")).toBeFocused();
    expect(await store.annotations()).toEqual([]);
});

test("retrying Quick Annotation clears the original selection after a newer editor on that range was cancelled", async ({ app, reader }) => {
    const { selection, highlights, view } = await selectHeading(reader, app);
    const store = noteStore(app);
    await store.blockInserts();
    await reader.keyboard.press("Alt+Shift+q");
    const alert = reader.getByRole("alert").filter({ hasText: "The annotation could not be saved." });
    await expect(alert).toContainText("Preface");
    expect(await store.annotations()).toEqual([]);

    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(editor.locator("form p").first()).toHaveText("Preface");
    await editor.getByRole("textbox", { name: "Annotation note" }).fill("Cancelled draft");
    await reader.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    await expect.poll(selection).toMatchObject({ focused: true, type: "Range", text: "Preface" });

    await store.allowInserts();
    // Wait for the reader to receive the clear notification before repeating the shortcut.
    const cleared = await view.evaluateHandle(element => {
        let received = false;
        const receive = (event: Event) => {
            if ((event as Electron.IpcMessageEvent).channel !== "R2_EVENT_READING_LOCATION_CLEAR_SELECTION") return;
            received = true;
            element.removeEventListener("ipc-message", receive);
        };
        element.addEventListener("ipc-message", receive);
        return () => received;
    });
    await alert.getByRole("button", { name: "Retry", exact: true }).press("Enter");
    await expect(alert).toBeHidden();
    await expect.poll(() => cleared.evaluate(received => received())).toBe(true);
    await cleared.dispose();
    expect(await selection()).toMatchObject({ text: "" });
    await expect.poll(highlights).toBe(1);
    await reader.keyboard.press("Alt+Shift+q");
    await expect(reader.getByRole("alert").filter({ hasText: "Select text before creating an annotation." })).toBeVisible();
    expect((await store.annotations()).map(row => row.comment)).toEqual([""]);
    expect(await highlights()).toBe(1);
});

test("an insert acknowledgement restores one Quick Annotation when the committed broadcast is lost", async ({ app, reader }) => {
    const { selection, highlights } = await selectHeading(reader, app);
    const store = noteStore(app);
    const win = await app.browserWindow(reader);
    const delivery = await win.evaluateHandle(({ webContents }: Electron.BrowserWindow) => {
        const send = webContents.send;
        const state = { dropped: "", delivered: "", restore: () => { webContents.send = send; } };
        webContents.send = (channel, ...args) => {
            const action = channel === "SYNC" && args[0]?.payload?.action;
            if (action?.type === "READER_NOTE_ADD_UPDATE" && action.payload.committed) {
                state.dropped = action.payload.newNote.uuid;
                return;
            }
            send.call(webContents, channel, ...args);
            if (action?.type === "READER_NOTE_INSERT_RESULT" && action.payload.outcome === "inserted") {
                state.delivered = action.payload.uuid;
            }
        };
        return state;
    });
    try {
        await reader.keyboard.press("Alt+Shift+q");
        await expect.poll(() => delivery.evaluate(state => !!state.dropped && state.dropped === state.delivered)).toBe(true);
        await expect.poll(selection).toMatchObject({ focused: true, text: "" });
        await expect.poll(highlights).toBe(1);
        await reader.getByRole("button", { name: "Navigation", exact: true }).click();
        await reader.getByRole("tab", { name: "Annotations", exact: true }).click();
        const notes = reader.getByRole("tabpanel", { name: "Annotations" }).locator("ol > li");
        await expect(notes).toHaveCount(1);
        await expect(notes).toContainText("Preface");
        expect((await store.annotations()).map(row => row.uuid)).toEqual([await delivery.evaluate(state => state.delivered)]);
    } finally {
        await delivery.evaluate(state => state.restore());
        await delivery.dispose();
    }
});

test("retry after a lost Quick Annotation reply keeps one saved note and a fresh selection at the same offsets", async ({ app, reader }) => {
    const { select, selection, highlights } = await selectHeading(reader, app);
    const store = noteStore(app);
    const pending = await holdInsertResults(app, reader);
    await reader.keyboard.press("Alt+Shift+q");
    await expect.poll(() => pending.evaluate(state => state.outcomes)).toEqual(["inserted"]);
    const original = await store.annotations();
    expect(original).toHaveLength(1);
    const alert = reader.getByRole("alert").filter({ hasText: "Thorium could not confirm whether the annotation was saved." });
    await expect(alert).toContainText("Preface", { timeout: 20_000 });
    expect(await selection()).toMatchObject({ focused: true, text: "Preface" });

    await select(0, 7);
    await alert.getByRole("button", { name: "Retry", exact: true }).press("Enter");
    await expect.poll(() => pending.evaluate(state => state.outcomes)).toEqual(["inserted", "matched"]);
    // The reader generated export selectors after the first insert. Both routes
    // must return those persisted selectors when the original request is retried.
    const selectors = await pending.evaluate(state => state.selectors);
    expect(selectors.broadcast).toContainEqual(expect.objectContaining({ type: "TextPositionSelector" }));
    expect(selectors.acknowledgement).toEqual(selectors.broadcast);
    // Drop the original reply and deliver only the retry's acknowledgement.
    await pending.evaluate(state => state.release(1));
    await pending.dispose();
    await expect(alert).toBeHidden();
    await expect.poll(highlights).toBe(1);
    expect(await store.annotations()).toEqual(original);
    expect(await selection()).toMatchObject({ type: "Range", text: "Preface" });
    await reader.locator("#annotationLabel").click();
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(editor.locator("form p").first()).toHaveText("Preface");
});

test("a retry in one window must not reinsert a note already deleted in the other window", async ({ app, reader, library }) => {
    await selectHeading(reader, app);
    const store = noteStore(app);
    const win = await app.browserWindow(reader);
    const delivery = await win.evaluateHandle(({ webContents }: Electron.BrowserWindow) => {
        const send = webContents.send;
        // Lose only the first confirmation. Delay delivery starting at the delete
        // until main has processed Retry, then flush the messages in FIFO order.
        const queued: Array<() => void> = [];
        const state = {
            outcomes: [] as string[], deleted: false,
            restore: () => { webContents.send = send; },
        };
        webContents.send = (channel, ...args) => {
            const action = channel === "SYNC" && args[0]?.payload?.action;
            if (action?.type === "READER_NOTE_INSERT_RESULT") {
                state.outcomes.push(action.payload.outcome);
                if (state.outcomes.length === 1) return;
            }
            if (action?.type === "READER_NOTE_REMOVE") state.deleted = true;
            if (state.deleted && state.outcomes.length < 2) {
                queued.push(() => send.call(webContents, channel, ...args));
                return;
            }
            queued.splice(0).forEach(sendMessage => sendMessage());
            send.call(webContents, channel, ...args);
        };
        return state;
    });
    try {
        await reader.keyboard.press("Alt+Shift+q");
        await expect.poll(() => delivery.evaluate(state => state.outcomes)).toEqual(["inserted"]);
        expect(await store.annotations()).toHaveLength(1);
        const alert = reader.getByRole("alert").filter({ hasText: "Thorium could not confirm whether the annotation was saved." });
        await expect(alert).toContainText("Preface", { timeout: 20000 });
        await library.bringToFront();
        await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
        await library.getByRole("main").getByRole("button", { name: "Grid", exact: true }).press("Enter");
        await library.locator("a[aria-label^='Accessible EPUB 3']").first().press("Enter");
        const other = () => app.windows().find(w => w !== reader && w.url().includes("index_reader.html"));
        await expect.poll(() => !!other(), { timeout: 20000 }).toBe(true);
        const second = other()!;
        await second.getByRole("button", { name: "Navigation", exact: true }).click();
        await second.getByRole("tab", { name: "Annotations", exact: true }).click();
        const notes = second.getByRole("tabpanel", { name: "Annotations" });
        await notes.locator('button[title="Delete"]').first().click();
        await second.getByRole("button", { name: "Delete", exact: true }).last().press("Enter");
        await expect.poll(() => delivery.evaluate(state => state.deleted)).toBe(true);
        await expect.poll(() => store.annotations()).toEqual([]);
        await reader.bringToFront();
        await alert.getByRole("button", { name: "Retry", exact: true }).press("Enter");
        await expect.poll(() => delivery.evaluate(state => state.outcomes.length)).toBe(2);
        await expect(alert).toBeHidden();
        expect(await delivery.evaluate(state => state.outcomes)).toEqual(["inserted", "conflict"]);
        expect(await store.annotations()).toEqual([]);
    } finally {
        await delivery.evaluate(state => state.restore());
        await delivery.dispose();
    }
});

test("quick annotation clears the saved range without opening the editor or leaving the EPUB", async ({ app, reader }) => {
    const { selection, view, highlights } = await selectHeading(reader, app);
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
    await expect.poll(highlights).toBe(1);
    await expect(reader.getByRole("dialog", { name: "Annotation", exact: true })).toBeHidden();
    await expect.poll(selection).toMatchObject({ focused: true, text: "" });
});
