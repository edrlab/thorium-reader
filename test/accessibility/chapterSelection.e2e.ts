import { expect, type Locator, type Page } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { openPreface, test as base } from "./fixtures";

const formats = ["WebPub", "DAISY text", "EPUB"] as const;
const test = base.extend<{ format: typeof formats[number] }>({
    format: ["WebPub", { option: true }],
    publicationPath: async ({ format, publicationPath }, use, info) => {
        if (format === "EPUB") {
            await use(publicationPath);
            return;
        }
        const file = info.outputPath("chapters.webpub");
        const zip = new ZipFile();
        const readingOrder = ["Overview", "Preface", "Introduction"].map((title, index) => {
            const href = `pr0${index}.xhtml`;
            zip.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml">
                <head><title>${title}</title></head>
                <body><h1 id="preface_h">${title}</h1><p>Chapter text.</p></body></html>`), href);
            return { title, href, type: "application/xhtml+xml" };
        });
        zip.addBuffer(Buffer.from(JSON.stringify({
            "@context": "https://readium.org/webpub-manifest/context.jsonld",
            metadata: {
                "@type": "http://schema.org/Book", title: "Chapters", language: "en",
                ReadiumWebPublicationConvertedFrom: format === "DAISY text" ? "DAISY_textNCX" : undefined,
            },
            readingOrder,
            toc: readingOrder.map(({ title, href }) => ({ title, href: href + "#preface_h" })),
        })), "manifest.json");
        const done = pipeline(zip.outputStream, createWriteStream(file));
        zip.end();
        await done;
        await use(file);
    },
});

async function selectFirstWord(reader: Page, view: Locator) {
    const point = await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const heading = document.querySelector("h1,h2");
        const range = document.createRange();
        range.setStart(heading.firstChild, 0);
        range.setEnd(heading.firstChild, 3);
        const rect = range.getBoundingClientRect();
        return { x: (rect.left + rect.width / 2) / innerWidth, y: (rect.top + rect.height / 2) / innerHeight };
    })()`));
    const box = await view.boundingBox();
    await reader.mouse.dblclick(box.x + point.x * box.width, box.y + point.y * box.height);
}

for (const format of formats) {
    test.describe(format, () => {
        test.use({ format });
        test("changing chapters discards the previous mouse selection before annotating", async ({ app, reader }) => {
            await openPreface(reader, app);
            const view = reader.locator("webview[src*='/pr01.xhtml']");
            const reports = await view.evaluateHandle(el => {
                const state = { selected: "", ready: false, hold: false };
                el.addEventListener("dom-ready", () => { state.ready = true; }, { once: true });
                el.addEventListener("ipc-message", event => {
                    const { channel, args } = event as Electron.IpcMessageEvent;
                    if (channel !== "R2_EVENT_READING_LOCATION") return;
                    // Reproduce the interval before the next chapter reports its first location.
                    if (state.hold) event.stopImmediatePropagation();
                    state.selected = args[0].selectionInfo?.cleanText?.trim();
                }, true);
                return state;
            });
            await selectFirstWord(reader, view);
            await expect.poll(() => reports.evaluate(s => s.selected)).toBe("Preface");
            await reports.evaluate(s => { s.hold = true; });
            await reader.keyboard.press("Control+PageDown");
            const href = format === "EPUB" ? "pr01s02.xhtml" : "pr02.xhtml";
            const next = reader.locator(`webview[src*='/${href}']`);
            await expect(next).toBeAttached();
            await expect.poll(() => reports.evaluate(s => s.ready)).toBe(true);
            await reader.keyboard.press("Alt+Shift+a");
            const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
            await expect(reader.getByRole("alert").filter({ hasText: "Select text before creating an annotation." })).toBeVisible();
            await expect(editor).toBeHidden();

            await reports.evaluate(s => { s.hold = false; });
            await selectFirstWord(reader, next);
            const word = format === "EPUB" ? "Using" : "Introduction";
            await expect.poll(() => reports.evaluate(s => s.selected)).toBe(word);
            await reader.keyboard.press("Alt+Shift+a");
            await expect(editor.locator("form p").first()).toHaveText(word);
            await reports.dispose();
        });
    });
}
