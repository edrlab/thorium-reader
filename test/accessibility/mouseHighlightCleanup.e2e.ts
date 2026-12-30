import { expect } from "@playwright/test";
import { openPreface, test } from "./fixtures";
import { holdReport, saveWithDelayedHighlight, selectWord } from "./mouseAnnotation";

for (const { name, replacement, delayReport } of [
    { name: "toolbar Save clears its original mouse selection before drawing the highlight" },
    { name: "delayed toolbar cleanup preserves a mouse selection of another word", replacement: "Accessibility" },
    { name: "delayed toolbar cleanup preserves a new mouse selection of the same word", replacement: "Preface" },
    { name: "a delayed clear notification preserves a new mouse selection of the same word", replacement: "Preface", delayReport: true },
]) {
    test(name, async ({ reader, app }) => {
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
        const point = (index: number) => ({
            x: box.x + box.width * points[index][0], y: box.y + box.height * points[index][1],
        });
        const selection = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
            "getSelection().toString().trim()"));

        const original = await selectWord(reader, view, point(0), "Preface");
        const pending = await saveWithDelayedHighlight(reader, view, "Preface");
        const reply = delayReport ? await holdReport(view, "clear") : undefined;
        if (reply) {
            await pending.clear();
            await expect.poll(() => reply.evaluate(state => !!state.held)).toBe(true);
            expect(await selection()).toBe("");
        }
        if (replacement) {
            if (replacement === "Preface") {
                await reader.mouse.click(point(1).x, point(1).y);
                await expect.poll(selection).toBe("");
            }
            await selectWord(reader, view, point(replacement === "Preface" ? 0 : 1), replacement, original);
        }
        await expect.poll(selection).toBe(replacement || "Preface");
        if (reply) {
            await reply.evaluate(state => state.release());
            await reply.dispose();
        } else {
            await pending.clear();
        }
        if (!replacement) await expect.poll(selection).toBe("");
        await pending.draw();
        expect(await selection()).toBe(replacement || "");
        if (replacement) {
            await reader.locator("#annotationLabel").click();
            const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
            await expect(editor.locator("form p").first()).toHaveText(replacement);
        }
    });
}
