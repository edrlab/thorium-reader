import { expect } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { test as base } from "./fixtures";

const test = base.extend<{ layout: "1 col" | "2 cols" | "Scrollable" | "fixed" }>({
    layout: ["2 cols", { option: true }],
    publicationPath: async ({ layout }, use, info) => {
        const file = info.outputPath("selection.epub");
        const zip = new ZipFile();
        const add = (name: string, xml: string) => zip.addBuffer(Buffer.from(xml), name);
        const fixed = layout === "fixed";
        zip.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
        add("META-INF/container.xml", `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
            <rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
        add("package.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:identifier id="id">urn:thorium:selection</dc:identifier><dc:title>Selection</dc:title>
                <dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
                ${fixed ? '<meta property="rendition:layout">pre-paginated</meta>' : ""}
            </metadata>
            <manifest><item id="nav" properties="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>
                <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest>
            <spine><itemref idref="chapter"/></spine></package>`);
        add("nav.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
            <head><title>Contents</title></head><body><nav epub:type="toc"><ol>
            <li><a href="chapter.xhtml#first">Chapter</a></li></ol></nav></body></html>`);
        add("chapter.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml">
            <head><title>Chapter</title>${fixed ? '<meta name="viewport" content="width=600,height=600"/>' : ""}</head>
            <body><h1 id="first">Alpha</h1><p ${layout === "2 cols" ? 'style="break-before:column"' : ""}>Bravo</p></body></html>`);
        const done = pipeline(zip.outputStream, createWriteStream(file));
        zip.end();
        await done;
        await use(file);
    },
});

for (const [layout, action] of [
    ["2 cols", "edit"], ["1 col", "edit"], ["Scrollable", "edit"], ["fixed", "edit"],
    ["2 cols", "quick"], ["2 cols", "clear"],
] as const) {
    test.describe(`${layout} / ${action}`, () => {
        test.use({ layout });
        test("immediate annotation respects the latest mouse selection", async ({ app, reader }) => {
            const win = await app.browserWindow(reader);
            await win.evaluate(w => w.setContentSize(1100, 620));
            if (layout !== "fixed") {
                await reader.getByRole("button", { name: "Reader settings" }).click();
                await reader.getByRole("tab", { name: "Display", exact: true }).click();
                const mode = reader.getByRole("radio", { name: layout, exact: true });
                await mode.press("Space");
                await expect(mode).toBeChecked();
                await reader.keyboard.press("Escape");
                await expect(mode).toBeHidden();
            }
            await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
            await reader.locator("a[data-href='chapter.xhtml#first']").press("Enter");
            const view = reader.locator("webview[src*='/chapter.xhtml']");
            await expect(view).toBeFocused();

            const points = await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`
                Array.from(document.querySelectorAll("h1,p"), el => {
                    const range = document.createRange();
                    range.selectNodeContents(el);
                    const rect = range.getBoundingClientRect();
                    return { x: (rect.left + rect.width / 2) / innerWidth, y: (rect.top + rect.height / 2) / innerHeight };
                })`));
            if (layout === "2 cols") {
                expect(points[0].x).toBeLessThan(0.5);
                expect(points[1].x).toBeGreaterThan(0.5);
            }
            const box = await view.boundingBox();
            const clickWord = (i: number, clickCount: number) => reader.mouse.click(
                box.x + points[i].x * box.width, box.y + points[i].y * box.height, { clickCount });
            const reports = await view.evaluateHandle(el => {
                const state = { selected: "", highlighted: "" };
                el.addEventListener("ipc-message", event => {
                    const { channel, args } = event as Electron.IpcMessageEvent;
                    if (channel === "R2_EVENT_READING_LOCATION") state.selected = args[0].selectionInfo?.cleanText;
                    if (channel === "R2_EVENT_HIGHLIGHT_CREATE") state.highlighted = args[0].highlights?.[0]?.selectionInfo?.cleanText;
                });
                return state;
            });
            await clickWord(0, 2);
            await expect.poll(() => reports.evaluate(s => s.selected)).toBe("Alpha");

            // Only the first selection should settle before the shortcut.
            await clickWord(1, action === "clear" ? 1 : 2);
            await reader.keyboard.press(action === "quick" ? "Alt+Shift+q" : "Alt+Shift+a");
            const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
            if (action === "clear") {
                await expect(reader.getByRole("alert").filter({ hasText: "Select text before creating an annotation." })).toBeVisible();
                await expect(editor).toBeHidden();
                await reports.dispose();
                return;
            }
            if (action === "edit") {
                await expect(editor.locator("form p").first()).toHaveText("Bravo");
                await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
            }
            await expect.poll(() => reports.evaluate(s => s.highlighted)).toBe("Bravo");
            await expect(editor).toBeHidden();
            await reports.dispose();
        });
    });
}
