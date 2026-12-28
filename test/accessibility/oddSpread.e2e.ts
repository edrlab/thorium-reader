import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { test as base } from "./fixtures";

const test = base.extend<{ direction: "ltr" | "rtl" }>({
    direction: ["ltr", { option: true }],
    publicationPath: async ({ direction }, use, info) => {
        const file = info.outputPath("odd-spread.epub");
        const zip = new ZipFile();
        const add = (name: string, xml: string) => zip.addBuffer(Buffer.from(xml), name);
        zip.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
        add("META-INF/container.xml", `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
            <rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
        add("package.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:identifier id="id">urn:thorium:odd-spread</dc:identifier><dc:title>Three columns</dc:title>
                <dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
            </metadata>
            <manifest><item id="nav" properties="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>
                <item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>
                <item id="second" href="second.xhtml" media-type="application/xhtml+xml"/></manifest>
            <spine page-progression-direction="${direction}"><itemref idref="chapter"/><itemref idref="second"/></spine></package>`);
        add("nav.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
            <head><title>Contents</title></head><body><nav epub:type="toc"><ol>
            <li><a href="chapter.xhtml#first">Alpha</a></li>
            <li><a href="chapter.xhtml#last">Charlie</a></li>
            <li><a href="second.xhtml">Delta</a></li></ol></nav></body></html>`);
        add("chapter.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml" dir="${direction}">
            <head><title>Chapter</title></head><body><h1 id="first">Alpha</h1>
            <p style="break-before:column">Bravo</p><p style="break-before:column" id="last">Charlie</p></body></html>`);
        add("second.xhtml", `<html xmlns="http://www.w3.org/1999/xhtml" dir="${direction}">
            <head><title>Second chapter</title></head><body><h1>Delta</h1></body></html>`);
        const done = pipeline(zip.outputStream, createWriteStream(file));
        zip.end();
        await done;
        await use(file);
    },
});

async function turnDuringResize(app: ElectronApplication, reader: Page, direction: "ltr" | "rtl", start: "first" | "last") {
    const win = await app.browserWindow(reader);
    await win.evaluate(w => w.setContentSize(1100, 620));
    await reader.getByRole("button", { name: "Reader settings" }).click();
    await reader.getByRole("tab", { name: "Display", exact: true }).click();
    const two = reader.getByRole("radio", { name: "2 cols", exact: true });
    await two.press("Space");
    await expect(two).toBeChecked();
    await reader.keyboard.press("Escape");
    await expect(two).toBeHidden();

    const view = reader.locator("webview[src*='/chapter.xhtml']");
    await expect(view).toBeVisible();
    const layout = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const root = document.documentElement;
        const last = document.getElementById("last").getBoundingClientRect();
        return {
            pad: !!document.getElementById("r2-extra-column-pad"),
            spreads: root.scrollWidth / root.clientWidth,
            page: root.scrollLeft / root.clientWidth,
            lastVisible: last.left >= 0 && last.right <= root.clientWidth,
        };
    })()`));

    expect(await app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .find(w => w.getType() === "webview" && w.getURL().includes("/chapter.xhtml"))?.caretBrowsingEnabled)).toBe(false);

    const lastVisible = start === "last";
    const page = lastVisible ? (direction === "rtl" ? -1 : 1) : 0;
    const resize = () => win.evaluate(w => w.setContentSize(1100, w.getContentSize()[1] === 650 ? 720 : 650));
    // The resize observer starts asynchronously. Establish a padded spread before
    // navigating so the last column can be positioned at a full viewport offset.
    await expect(async () => {
        if (!(await layout()).pad) {
            await resize();
            await expect.poll(layout, { timeout: 1000 }).toMatchObject({ pad: true, spreads: 2 });
        }
        await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
        await reader.locator(`a[data-href='chapter.xhtml#${start}']`).press("Enter");
        await expect(view).toBeFocused();
        await expect.poll(layout, { timeout: 1500 }).toMatchObject({ pad: true, spreads: 2, page, lastVisible });

        await resize();
        // Removing the pad clamps the last spread to half a viewport.
        await expect.poll(layout, { intervals: [15], timeout: 1000 }).toMatchObject({
            pad: false, spreads: 1.5, page: page / 2, lastVisible,
        });
    }).toPass({ timeout: 10000 });
    await reader.keyboard.press(direction === "rtl" ? "Control+Comma" : "Control+Period");
    return layout;
}

for (const direction of ["ltr", "rtl"] as const) {
    test.describe(direction, () => {
        test.use({ direction });

        test("a page turn during resize reaches the last odd column", async ({ app, reader }) => {
            const layout = await turnDuringResize(app, reader, direction, "first");
            await expect.poll(layout, { timeout: 3500 }).toMatchObject({
                pad: true, spreads: 2, page: direction === "rtl" ? -1 : 1, lastVisible: true,
            });
        });

        test("a page turn from the last spread during resize opens the next chapter", async ({ app, reader }) => {
            await turnDuringResize(app, reader, direction, "last");
            await expect(reader.locator("webview[src*='/second.xhtml']")).toBeVisible();
        });
    });
}
