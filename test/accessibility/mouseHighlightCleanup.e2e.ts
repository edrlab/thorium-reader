import { expect } from "@playwright/test";
import { openPreface, test } from "./fixtures";
import { saveWithDelayedHighlight, selectWord } from "./mouseAnnotation";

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
        const point = (index: number) => ({
            x: box.x + box.width * points[index][0], y: box.y + box.height * points[index][1],
        });
        const selection = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
            "getSelection().toString().trim()"));

        await selectWord(reader, view, point(0), "Preface");
        const release = await saveWithDelayedHighlight(reader, view, "Preface");
        if (replacement) {
            if (replacement === "Preface") {
                await reader.mouse.click(point(1).x, point(1).y);
                await expect.poll(selection).toBe("");
            }
            await selectWord(reader, view, point(replacement === "Preface" ? 0 : 1), replacement);
        }
        await expect.poll(selection).toBe(replacement || "Preface");
        await release();
        expect(await selection()).toBe(replacement || "");
        if (replacement) {
            await reader.locator("#annotationLabel").click();
            const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
            await expect(editor.locator("form p").first()).toHaveText(replacement);
        }
    });
}
