import { expect } from "@playwright/test";
import { openPreface, test } from "./fixtures";

for (const replacement of [undefined, "Accessibility", "Preface"]) {
    test(replacement ? `a delayed highlight preserves a fresh mouse selection of ${replacement}` :
        "a saved highlight clears its original mouse selection", async ({ reader, app }) => {
        await openPreface(reader, app);
        const view = reader.locator("webview[src*='/pr01.xhtml']");
        const points: number[][] = await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`
            ["#preface_h", "#_preface p"].map(selector => {
                const text = document.querySelector(selector).firstChild;
                const range = document.createRange();
                range.setStart(text, 0);
                range.setEnd(text, 3);
                const rect = range.getBoundingClientRect();
                return [(rect.x + rect.width / 2) / innerWidth, (rect.y + rect.height / 2) / innerHeight];
            })`));
        const box = await view.boundingBox();
        const point = (index: number): [number, number] => [
            box.x + box.width * points[index][0], box.y + box.height * points[index][1],
        ];
        const selection = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
            "getSelection().toString().trim()"));
        const pending = await view.evaluateHandle(el => {
            const guest = el as Electron.WebviewTag;
            const send = guest.send;
            let release: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });
            const state = { release, waiting: false, drawn: false, selected: "" };
            el.addEventListener("ipc-message", event => {
                const { channel, args } = event as Electron.IpcMessageEvent;
                if (channel === "R2_EVENT_READING_LOCATION") {
                    state.selected = args[0].selectionInfo?.cleanText?.trim() || "";
                } else if (channel === "R2_EVENT_HIGHLIGHT_CREATE" && args[0].highlights?.[0]?.group === "annotation") {
                    state.drawn = true;
                }
            });
            // Hold the real saved highlight until the next selection has reached the reader.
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

        await reader.mouse.dblclick(...point(0));
        await expect.poll(() => pending.evaluate(s => s.selected)).toBe("Preface");
        await reader.locator("#annotationLabel").click();
        const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
        await expect(editor.locator("form p").first()).toHaveText("Preface");
        await editor.getByRole("button", { name: "Save", exact: true }).click();
        await expect(editor).toBeHidden();
        await expect.poll(() => pending.evaluate(s => s.waiting)).toBe(true);
        if (replacement) {
            if (replacement === "Preface") {
                await reader.mouse.click(...point(1));
                await expect.poll(selection).toBe("");
            }
            await pending.evaluate(s => { s.selected = ""; });
            await reader.mouse.dblclick(...point(replacement === "Preface" ? 0 : 1));
            await expect.poll(() => pending.evaluate(s => s.selected)).toBe(replacement);
        }
        await expect.poll(selection).toBe(replacement || "Preface");
        await pending.evaluate(s => s.release());
        await expect.poll(() => pending.evaluate(s => s.drawn)).toBe(true);
        await pending.dispose();
        expect(await selection()).toBe(replacement || "");
        if (replacement) {
            await reader.locator("#annotationLabel").click();
            await expect(editor.locator("form p").first()).toHaveText(replacement);
        }
    });
}
