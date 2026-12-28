import { expect, type Locator } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { test } from "./fixtures";

const pages = [
    { side: "left", word: "Alpha" },
    { side: "right", word: "Bravo" },
];

test.use({
    publicationPath: async ({}, provide, info) => {
        const file = info.outputPath("spread.epub");
        const zip = new ZipFile();
        const add = (name: string, xml: string) => zip.addBuffer(Buffer.from(xml), name);
        zip.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
        add("META-INF/container.xml", `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
            <rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
        add("package.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:identifier id="id">urn:thorium:spread</dc:identifier><dc:title>Spread</dc:title>
                <dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
                <meta property="rendition:layout">pre-paginated</meta>
            </metadata>
            <manifest><item id="nav" properties="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>
                ${pages.map(({ side }) => `<item id="${side}" href="${side}.xhtml" media-type="application/xhtml+xml"/>`).join("")}
            </manifest>
            <spine>${pages.map(({ side }) => `<itemref idref="${side}" properties="page-spread-${side}"/>`).join("")}</spine></package>`);
        add("nav.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
            <head><title>Contents</title></head><body><nav epub:type="toc"><ol>
            ${pages.map(({ side, word }) => `<li><a href="${side}.xhtml">${word}</a></li>`).join("")}</ol></nav></body></html>`);
        for (const { side, word } of pages) {
            add(side + ".xhtml", `<html xmlns="http://www.w3.org/1999/xhtml">
                <head><title>${word}</title><meta name="viewport" content="width=400,height=600"/></head>
                <body><h1>${word}</h1></body></html>`);
        }
        const done = pipeline(zip.outputStream, createWriteStream(file));
        zip.end();
        await done;
        await provide(file);
    },
});

async function headingCenter(view: Locator) {
    // The guest's CSS coordinates are scaled to fit its side of the spread.
    const point = await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const range = document.createRange();
        range.selectNodeContents(document.querySelector("h1"));
        const rect = range.getBoundingClientRect();
        return { x: (rect.left + rect.width / 2) / innerWidth, y: (rect.top + rect.height / 2) / innerHeight };
    })()`));
    const box = await view.boundingBox();
    return { x: box.x + point.x * box.width, y: box.y + point.y * box.height };
}

for (const source of pages) {
    const facing = pages.find(page => page !== source);
    test(`one pending annotation renders once when switching from the ${source.side} page`, async ({ app, reader }) => {
        const win = await app.browserWindow(reader);
        await win.evaluate(w => w.setContentSize(1000, 650));
        const views = reader.locator("webview[data-wv-fxl]");
        await expect(views).toHaveCount(2);
        const original = reader.locator(`webview[data-wv-slot='${source.side}']`);
        const other = reader.locator(`webview[data-wv-slot='${facing.side}']`);
        await reader.getByRole("button", { name: "Navigation", exact: true }).click();
        await reader.locator(`a[data-href='${source.side}.xhtml']`).click();
        await expect(original).toBeFocused();

        const pending = await original.evaluateHandle(el => {
            const guest = el as Electron.WebviewTag;
            const send = guest.send;
            let release: () => void;
            const gate = new Promise<void>(resolve => { release = resolve; });
            const state = {
                release: () => { guest.send = send; release(); },
                selected: "", requests: 0, outstanding: new Set<number>(),
            };
            for (const view of document.querySelectorAll("webview[data-wv-fxl]")) {
                view.addEventListener("ipc-message", event => {
                    const { channel, args } = event as Electron.IpcMessageEvent;
                    if (channel === "R2_EVENT_READING_LOCATION" && args[0].selectionInfo) {
                        state.selected = args[0].selectionInfo.cleanText.trim();
                    } else if (view === el && channel === "R2_EVENT_HIGHLIGHT_CREATE") {
                        state.outstanding.delete(args[1]);
                    }
                });
            }
            // Hold the save and any redraw until the facing page has published its location.
            guest.send = async (channel, ...args) => {
                if (channel === "R2_EVENT_HIGHLIGHT_CREATE" && args[0].highlightDefinitions?.[0]?.group === "annotation") {
                    state.requests++;
                    state.outstanding.add(args[1]);
                    await gate;
                }
                return send.call(guest, channel, ...args);
            };
            return state;
        });

        const start = await headingCenter(original);
        await reader.mouse.dblclick(start.x, start.y);
        await expect.poll(() => pending.evaluate(s => s.selected)).toBe(source.word);
        await reader.locator("#annotationLabel").click();
        const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
        await expect(editor.locator("form p").first()).toHaveText(source.word);
        await editor.getByRole("button", { name: "Save", exact: true }).click();
        await expect(editor).toBeHidden();
        await expect.poll(() => pending.evaluate(s => s.requests)).toBe(1);

        const target = await headingCenter(other);
        await reader.mouse.dblclick(target.x, target.y);
        await expect.poll(() => pending.evaluate(s => s.selected)).toBe(facing.word);
        await pending.evaluate(s => s.release());
        await expect.poll(() => pending.evaluate(s => s.outstanding.size)).toBe(0);
        const count = (view: Locator) => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
            "document.querySelectorAll('.R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]').length"));
        expect(await count(original)).toBe(1);
        expect(await count(other)).toBe(0);
        expect(await pending.evaluate(s => s.requests)).toBe(1);
        await pending.dispose();
    });
}

for (const { side, word, delayed, toolbar } of pages.flatMap(page => [
    { ...page, delayed: "empty", toolbar: false },
    { ...page, delayed: "empty", toolbar: true },
    { ...page, delayed: "selection", toolbar: false },
    { ...page, delayed: "selection", toolbar: true },
])) {
    const zoom = delayed === "empty" && !toolbar && side === "left";
    const report = delayed === "empty" ? "empty location" : "selection";
    const context = toolbar ? " with toolbar focus" : zoom ? " after zoom" : "";
    test(`a late ${report} from the other page preserves the ${side} selection${context}`, async ({ app, reader }) => {
        const win = await app.browserWindow(reader);
        await win.evaluate(w => w.setContentSize(1000, 650));
        const views = reader.locator("webview[data-wv-fxl]");
        await expect(views).toHaveCount(2);
        const selected = reader.locator(`webview[data-wv-slot='${side}']`);
        const opposite = pages.find(page => page.side !== side);
        const other = reader.locator(`webview[data-wv-slot='${opposite.side}']`);
        const navigate = async (slot: string) => {
            await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
            await reader.locator(`a[data-href='${slot}.xhtml']`).press("Enter");
            await expect(reader.locator(`webview[data-wv-slot='${slot}']`)).toBeFocused();
        };
        await navigate(delayed === "empty" ? side : opposite.side);

        // Hold the real click location until the opposite guest has published its selection.
        const pending = await other.evaluateHandle((view, expectedText) => {
            const state = { held: undefined as Event | undefined, release: () => view.dispatchEvent(state.held) };
            const receive = (event: Event) => {
                const { channel, args } = event as Electron.IpcMessageEvent;
                if (channel === "R2_EVENT_READING_LOCATION" && args[0].selectionInfo?.cleanText === expectedText) {
                    event.stopImmediatePropagation();
                    view.removeEventListener("ipc-message", receive, true);
                    state.held = event;
                }
            };
            view.addEventListener("ipc-message", receive, true);
            return state;
        }, delayed === "empty" ? undefined : opposite.word);
        const start = await headingCenter(other);
        if (delayed === "empty") {
            await reader.mouse.click(start.x, start.y);
        } else {
            await reader.mouse.dblclick(start.x, start.y);
        }
        await expect.poll(() => pending.evaluate(state => !!state.held)).toBe(true);
        if (delayed !== "empty") await navigate(side);
        const published = await selected.evaluateHandle(view => {
            let text: string | undefined;
            const receive = (event: Event) => {
                const { channel, args } = event as Electron.IpcMessageEvent;
                if (channel === "R2_EVENT_READING_LOCATION" && args[0].selectionInfo) {
                    text = args[0].selectionInfo.cleanText;
                    view.removeEventListener("ipc-message", receive);
                }
            };
            view.addEventListener("ipc-message", receive);
            return () => text;
        });
        const target = await headingCenter(selected);
        await reader.mouse.dblclick(target.x, target.y);
        await expect.poll(() => published.evaluate(read => read())).toBe(word);
        await published.dispose();

        if (zoom) {
            const size = await selected.getAttribute("data-wv-fxl");
            await reader.keyboard.press("Control+9");
            await expect(selected).not.toHaveAttribute("data-wv-fxl", size);
        }
        const trigger = toolbar ? reader.locator("#annotationButton") : selected;
        if (toolbar) await trigger.focus();
        await pending.evaluate(state => state.release());
        await pending.dispose();
        await expect(trigger).toBeFocused();
        expect(await selected.evaluate(el => (el as Electron.WebviewTag).executeJavaScript("getSelection().toString().trim()"))).toBe(word);
        await reader.keyboard.press(toolbar ? "Enter" : "Alt+Shift+a");
        const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
        await expect(editor.locator("form p").first()).toHaveText(word);
        await editor.getByRole("textbox", { name: "Annotation note" }).fill("Keep this quote");
        await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect(editor).toBeHidden();
        const highlights = (view: Locator) => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
            "document.querySelectorAll('.R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]').length"));
        await expect.poll(() => highlights(selected)).toBe(1);
        expect(await highlights(other)).toBe(0);
    });
}
