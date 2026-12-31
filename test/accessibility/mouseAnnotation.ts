import { expect, type Locator, type Page } from "@playwright/test";

export function holdReport(guest: Locator, kind: "clear" | "location", text?: string) {
    return guest.evaluateHandle((view, expected) => {
        const state = { held: undefined as Event | undefined, release: () => view.dispatchEvent(state.held) };
        const receive = (event: Event) => {
            const { channel, args } = event as Electron.IpcMessageEvent;
            if (expected.kind === "clear" ? channel === "R2_EVENT_READING_LOCATION_CLEAR_SELECTION" :
                channel === "R2_EVENT_READING_LOCATION" && args[0].selectionInfo?.cleanText === expected.text) {
                event.stopImmediatePropagation();
                view.removeEventListener("ipc-message", receive, true);
                state.held = event;
            }
        };
        view.addEventListener("ipc-message", receive, true);
        return state;
    }, { kind, text });
}

export async function selectWord(reader: Page, view: Locator, point: { x: number; y: number }, word: string, previous?: string) {
    const published = await view.evaluateHandle((el, expected) => {
        let generation: string | undefined;
        const receive = (event: Event) => {
            const { channel, args } = event as Electron.IpcMessageEvent;
            if (channel === "R2_EVENT_READING_LOCATION" && args[0].selectionInfo?.cleanText.trim() === expected.word &&
                args[0].selectionGeneration && args[0].selectionGeneration !== expected.previous) {
                generation = args[0].selectionGeneration;
                el.removeEventListener("ipc-message", receive);
            }
        };
        el.addEventListener("ipc-message", receive);
        return () => generation;
    }, { word, previous });
    await reader.mouse.dblclick(point.x, point.y);
    await expect.poll(() => published.evaluate(read => read())).toBeTruthy();
    const generation = await published.evaluate(read => read());
    await published.dispose();
    return generation;
}

export async function saveWithDelayedHighlight(reader: Page, view: Locator, word: string) {
    await reader.locator("#annotationLabel").click();
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(editor.locator("form p").first()).toHaveText(word);
    const pending = await view.evaluateHandle(el => {
        const guest = el as Electron.WebviewTag;
        const send = guest.send;
        let release: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const state = {
            clear: undefined as (() => Promise<void>) | undefined,
            release: () => { guest.send = send; release(); },
            eventID: undefined as number | undefined,
            highlight: undefined as { id: string; quote: string } | undefined,
        };
        const receive = (event: Event) => {
            const { channel, args } = event as Electron.IpcMessageEvent;
            if (channel !== "R2_EVENT_HIGHLIGHT_CREATE" || args[1] !== state.eventID) return;
            const highlight = args[0].highlights?.[0];
            state.highlight = { id: highlight?.id, quote: highlight?.selectionInfo?.cleanText?.trim() };
            el.removeEventListener("ipc-message", receive);
        };
        el.addEventListener("ipc-message", receive);
        guest.send = async (channel, ...args) => {
            // Save sends cleanup independently of drawing. Hold both until the
            // mouse has selected a replacement, then deliver cleanup first.
            if (channel === "R2_EVENT_CLEAR_SELECTION_IF_CURRENT") {
                return new Promise<void>(resolve => {
                    state.clear = () => {
                        const sent = send.call(guest, channel, ...args);
                        resolve(sent);
                        return sent;
                    };
                });
            }
            // Changing the active page can trigger a redraw. Match only the original reply.
            if (channel === "R2_EVENT_HIGHLIGHT_CREATE" && args[0].highlightDefinitions?.[0]?.group === "annotation") {
                state.eventID ??= args[1];
                await gate;
            }
            return send.call(guest, channel, ...args);
        };
        return state;
    });
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editor).toBeHidden();
    await expect.poll(() => pending.evaluate(s => !!s.clear && s.eventID !== undefined)).toBe(true);

    return {
        clear: () => pending.evaluate(s => s.clear()),
        draw: async () => {
            await pending.evaluate(s => s.release());
            await expect.poll(() => pending.evaluate(s => s.highlight)).toEqual({ id: expect.any(String), quote: word });
            const id = await pending.evaluate(s => s.highlight.id);
            await pending.dispose();
            await expect.poll(() => view.evaluate((el, highlightID) => (el as Electron.WebviewTag).executeJavaScript(
                `document.getElementById(${JSON.stringify(highlightID)})?.matches(".R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]")`),
            id)).toBe(true);
        },
    };
}
