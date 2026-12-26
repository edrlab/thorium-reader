import { expect, type Locator } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { applyTextSpacing, setAppZoom, test } from "./fixtures";

const title = "The wildlife of coastal habitats and the changes in extraordinary ocean ecosystems over many seasons";
const author = "Margaret Alexandra EdwardsLongUnbrokenSurname";

async function writeBook(path: string, name: string, index: number) {
    const book = new ZipFile();
    const written = pipeline(book.outputStream, createWriteStream(path));
    book.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
    book.addBuffer(Buffer.from(`<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`), "META-INF/container.xml");
    book.addBuffer(Buffer.from(`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:identifier id="id">urn:example:library-reflow:${index}</dc:identifier><dc:language>en</dc:language>
            <dc:title>${name}</dc:title><dc:creator>${author}</dc:creator>
            <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
        </metadata>
        <manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>
        <spine><itemref idref="chapter"/></spine>
    </package>`), "package.opf");
    book.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <head><title>Seabirds</title></head><body>
            <nav epub:type="toc"><ol><li><a href="#birds">Seabirds</a></li></ol></nav>
            <h1 id="birds">Seabirds</h1>
        </body></html>`), "chapter.xhtml");
    book.end();
    await written;
    return path;
}

async function expectNoHorizontalOverflow(container: Locator) {
    await expect.poll(() => container.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

async function expectCards(main: Locator, container: Locator) {
    await expectNoHorizontalOverflow(main);
    await expectNoHorizontalOverflow(container);
    const metadata = container.locator(".publication_title_wrapper").filter({ hasText: title });
    await expect(metadata.getByText(author, { exact: true })).toBeVisible();
    const publication = container.locator(".publication_main_container").filter({ hasText: title });
    await expect(publication).toHaveAttribute("aria-label", `${title} - ${author}`);
    await expect(publication).toHaveAttribute("title", `${title} - ${author}`);
    await expect(metadata.getByText(title, { exact: true })).toHaveCSS("text-overflow", "ellipsis");
    for (const [text, lines] of [[title, 1], [author, 2]] as const) {
        const label = metadata.getByText(text, { exact: true });
        await expect(label).toHaveCSS("overflow", "hidden");
        const height = await label.evaluate(el => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight));
        expect(height).toBeLessThanOrEqual(lines + 0.05);
    }
    const rows = new Map<number, number[]>();
    for (const card of await container.locator(".publication_wrapper").all()) {
        const [top, badge, trigger] = await card.evaluate(el => [
            el, el.querySelector(".publication_infos span"), el.querySelector(".dropdown_trigger"),
        ].map(item => Math.round(item.getBoundingClientRect().top)));
        if (rows.has(top)) {
            expect([badge, trigger]).toEqual(rows.get(top));
        } else {
            rows.set(top, [badge, trigger]);
        }
    }
    const menu = container.getByRole("button", { name: new RegExp("Menu.*" + title) });
    await menu.focus();
    await expect(menu).toBeInViewport({ ratio: 0.9 });
}

test("library cards align at 100%, 200% and 400% and only the data table scrolls sideways", async ({ app, library, reader }, info) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    const titles = [title, "Seabirds", "Tidal pools"];
    const books = await Promise.all(titles.map((name, i) =>
        writeBook(info.outputPath("book-" + i + ".epub"), name, i)));
    await app.evaluate(({ dialog }, filePaths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths });
    }, books);
    const main = library.getByRole("main");
    await main.getByRole("button", { name: "Import publication" }).press("Enter");
    const shelf = main.locator(".slider_wrapper").filter({ hasText: title });
    // The sample EPUB may already have moved to Resume reading when the reader closes.
    const homeCards = main.locator(".slider_wrapper .publication_title_wrapper");
    await expect(homeCards).toHaveCount(4);
    for (const name of titles) {
        await expect(shelf.locator(".publication_title_wrapper").getByText(name, { exact: true })).toHaveCount(1);
    }
    await expect(homeCards.getByText("Accessible EPUB 3", { exact: true })).toHaveCount(1);
    for (const zoom of [1, 2, 4] as const) {
        if (zoom === 2) {
            await applyTextSpacing(library);
        }
        await setAppZoom(app, library, zoom);
        await library.getByRole("button", { name: "Home", exact: true }).press("Enter");
        await expectCards(main, shelf);
        await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
        await main.getByRole("button", { name: "Grid", exact: true }).press("Enter");
        await expectCards(main, main.locator(".allBook_table_wrapper"));
        if (zoom === 1) {
            continue;
        }
        const page = main.getByRole("combobox", { name: "Current page: 1/1" });
        await page.focus();
        await expect(page).toBeInViewport({ ratio: 0.9 });

        await main.getByRole("button", { name: "Table", exact: true }).press("Enter");
        const table = main.getByRole("table");
        const row = table.getByRole("row").filter({ hasText: title });
        await expect(row).toBeVisible();
        await expectNoHorizontalOverflow(main);
        await expect.poll(() => table.evaluate(({ parentElement }) => parentElement.scrollHeight - parentElement.clientHeight)).toBeLessThanOrEqual(1);
        for (const text of [title, author]) {
            const action = row.getByText(text, { exact: true });
            await action.focus();
            await expect(action).toBeInViewport();
            expect(await action.evaluate((el) => {
                const box = el.getBoundingClientRect();
                const cell = el.closest("td").getBoundingClientRect();
                return box.top >= cell.top - 1 && box.bottom <= cell.bottom + 1 && box.width <= cell.width + 1;
            })).toBe(true);
        }
    }
});
