import { expect } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { test } from "./fixtures";

for (const labelled of [false, true]) {
    test.describe("Fixed layout with " + (labelled ? "page labels" : "spine numbers"), () => {
        test.use({
            publicationPath: async ({}, use, info) => {
                const path = info.outputPath("pages.epub");
                const book = new ZipFile();
                book.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
                book.addBuffer(Buffer.from(`<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
                    <rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles>
                </container>`), "META-INF/container.xml");
                book.addBuffer(Buffer.from(`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
                    <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                        <dc:identifier id="id">fixed-pages</dc:identifier><dc:title>Fixed pages</dc:title>
                        <dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
                        <meta property="rendition:layout">pre-paginated</meta><meta property="rendition:spread">none</meta>
                    </metadata>
                    <manifest>
                        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
                        <item id="one" href="one.xhtml" media-type="application/xhtml+xml"/>
                        <item id="two" href="two.xhtml" media-type="application/xhtml+xml"/>
                    </manifest>
                    <spine><itemref idref="one"/><itemref idref="two"/></spine>
                </package>`), "package.opf");
                book.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
                    <head><title>Contents</title></head><body>
                    <nav epub:type="toc"><ol><li><a href="one.xhtml">Start</a></li></ol></nav>
                    ${labelled ? '<nav epub:type="page-list"><ol><li><a href="one.xhtml">i</a></li><li><a href="two.xhtml">ii</a></li></ol></nav>' : ""}
                    </body></html>`), "nav.xhtml");
                for (const name of ["one", "two"]) {
                    book.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml">
                        <head><meta name="viewport" content="width=600,height=800"/><title>${name}</title></head>
                        <body><h1>${name}</h1></body></html>`), name + ".xhtml");
                }
                book.end();
                await pipeline(book.outputStream, createWriteStream(path));
                await use(path);
            },
        });

        test("Go to page accepts the publication's numbering and focuses the selected page", async ({ app, reader }) => {
            const loaded = (page: string) => app.evaluate(({ webContents }, name) => webContents.getAllWebContents()
                .find(wc => wc.getType() === "webview" && wc.getURL().includes(name + ".xhtml") && !wc.isLoading())
                ?.executeJavaScript("document.hasFocus()"), page);
            await expect.poll(() => loaded("one")).toBe(true);
            await reader.keyboard.press("Control+Shift+p");
            const panel = reader.getByRole("tabpanel", { name: "Go to page", exact: true });
            const number = panel.getByRole("combobox", { name: "Enter page number" });
            await expect(number).toBeFocused();
            await number.fill(labelled ? "ii" : "2");
            await number.press("Tab");
            const go = panel.getByRole("button", { name: "Go to", exact: true });
            await expect(go).toBeFocused();
            await go.press("Enter");
            await expect(panel).toBeHidden();
            await expect.poll(() => loaded("two")).toBe(true);
        });
    });
}
