import { expect, type Locator, type Page } from "@playwright/test";

export async function selectWord(reader: Page, view: Locator, point: { x: number; y: number }, word: string) {
    const published = await view.evaluateHandle(el => {
        let text: string | undefined;
        const receive = (event: Event) => {
            const { channel, args } = event as Electron.IpcMessageEvent;
            if (channel === "R2_EVENT_READING_LOCATION" && args[0].selectionInfo) {
                text = args[0].selectionInfo.cleanText.trim();
                el.removeEventListener("ipc-message", receive);
            }
        };
        el.addEventListener("ipc-message", receive);
        return () => text;
    });
    await reader.mouse.dblclick(point.x, point.y);
    await expect.poll(() => published.evaluate(read => read())).toBe(word);
    await published.dispose();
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
        // Changing the active page can trigger a redraw. Hold those sends too, but match the original reply.
        guest.send = async (channel, ...args) => {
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
    await expect.poll(() => pending.evaluate(s => s.eventID)).toBeDefined();

    return async () => {
        await pending.evaluate(s => s.release());
        await expect.poll(() => pending.evaluate(s => s.highlight)).toEqual({ id: expect.any(String), quote: word });
        const id = await pending.evaluate(s => s.highlight.id);
        await pending.dispose();
        expect(await view.evaluate((el, highlightID) => (el as Electron.WebviewTag).executeJavaScript(
            `document.getElementById(${JSON.stringify(highlightID)})?.matches(".R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]")`),
        id)).toBe(true);
    };
}
