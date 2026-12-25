import { expect, type Locator } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { applyTextSpacing, setAppZoom, test } from "./fixtures";

const title = "The wildlife of coastal habitats and the changes in extraordinary ocean ecosystems over many seasons";
const author = "Margaret Alexandra EdwardsLongUnbrokenSurname";
const description = "The coastal sand dunes offer shelter for nesting birds. ".repeat(10).trim();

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
            <dc:description>${description}</dc:description>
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

async function expectPublicationMenu(container: Locator, action: "Menu" | "Actions") {
    const name = `${action} (${title})`;
    const menu = container.getByRole("button", { name, exact: true });
    await menu.focus();
    await expect(menu).toBeInViewport({ ratio: 0.9 });
    await expect(menu).toHaveAttribute("aria-haspopup", "dialog");
    await menu.press("Enter");
    const dialog = container.page().getByRole("dialog", { name, exact: true });
    await expect(dialog.getByRole("button", { name: "About publication" })).toBeFocused();
    const actions = dialog.getByRole("button");
    for (let i = 0; i < await actions.count(); i++) {
        if (i > 0) await container.page().keyboard.press("Tab");
        const button = actions.nth(i);
        await expect(button).toBeFocused();
        await expect(button).toBeInViewport({ ratio: 0.9 });
        await expectNoHorizontalOverflow(button);
        expect(await button.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    }
    await expect(dialog.getByRole("button", { name: "Export notes" })).toBeFocused();
    // A focus change that bypasses native scrolling must still reveal the command.
    await actions.first().evaluate((button: HTMLButtonElement) => button.focus({ preventScroll: true }));
    await expect(actions.first()).toBeFocused();
    await expect(actions.first()).toBeInViewport({ ratio: 0.9 });
    await container.page().keyboard.press("Escape");
    await expect(menu).toBeFocused();
}

async function expectCards(main: Locator, container: Locator) {
    await expectNoHorizontalOverflow(main);
    await expectNoHorizontalOverflow(container);
    const metadata = container.locator(".publication_title_wrapper").filter({ hasText: title });
    await expect(metadata.getByText(author, { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(metadata.getByText(title, { exact: true }));
    await expectNoHorizontalOverflow(metadata.locator(".publication_authors"));
    await expect(container.getByRole("button", { name: `${title} ${author}`, exact: true })).toHaveAccessibleDescription("Read");
    await expectPublicationMenu(container, "Menu");
}

test("populated library shelves and grid wrap at 200% and 400% and only the data table scrolls sideways", async ({ app, library, reader }, info) => {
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
    await applyTextSpacing(library);

    for (const zoom of [2, 4] as const) {
        await setAppZoom(app, library, zoom);
        await library.getByRole("button", { name: "Home", exact: true }).press("Enter");
        await expectCards(main, shelf);
        await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
        await main.getByRole("button", { name: "Grid", exact: true }).press("Enter");
        await expect(main.getByRole("list", { name: "All publications" }).getByRole("listitem")).toHaveCount(4);
        await expect(main.getByRole("table")).toHaveCount(0);
        await expectCards(main, main.locator(".allBook_table_wrapper"));
        const page = main.getByRole("combobox", { name: "Current page: 1/1" });
        await page.focus();
        await expect(page).toBeInViewport({ ratio: 0.9 });

        await main.getByRole("button", { name: "Table", exact: true }).press("Enter");
        const table = main.getByRole("table");
        const row = table.getByRole("row").filter({ hasText: title });
        await expect(row).toBeVisible();
        await expect(row.locator("td:first-child img")).toHaveAttribute("alt", "");
        await expect(row.locator("td:first-child").getByRole("img")).toHaveCount(0);
        const sort = table.getByRole("button", { name: /^Title \(/ });
        const sortHeader = table.getByRole("columnheader").filter({ has: library.getByRole("button", { name: /^Title \(/ }) });
        if (zoom === 2) {
            await sort.press("Enter");
            await expect(sortHeader).toHaveAttribute("aria-sort", "ascending");
            await expect(sort).toHaveAccessibleName("Title (ascending)");
            await expect(sort).toBeFocused();
            await expect(table.locator("tbody tr").first()).toContainText("Accessible EPUB 3");
        } else {
            await expect(sortHeader).toHaveAttribute("aria-sort", "ascending");
            await sort.press("Space");
            await expect(sortHeader).toHaveAttribute("aria-sort", "descending");
            await expect(sort).toHaveAccessibleName("Title (descending)");
            await expect(sort).toBeFocused();
            await expect(table.locator("tbody tr").first()).toContainText("Tidal pools");
        }
        const rowHeader = row.getByRole("rowheader", { name: title, exact: true });
        await expect(rowHeader).toHaveAttribute("scope", "row");
        expect(await row.locator("td:first-child label").evaluate(label =>
            (label as HTMLLabelElement).control === label.closest("tr").querySelector("th[scope=row] button"))).toBe(true);
        await expect(row.getByRole("button", { name: title, exact: true })).toHaveAccessibleDescription("Read");
        await expect(row.getByRole("button", { name: author, exact: true })).toHaveAccessibleDescription("Filter by Author");
        await expectPublicationMenu(row, "Actions");
        const name = "Description: " + title;
        const details = row.getByRole("button", { name, exact: true });
        await details.press("Enter");
        const dialog = library.getByRole("dialog", { name, exact: true });
        await expect(dialog).toContainText(description);
        const panel = library.locator(".libraryPopover").filter({ has: dialog });
        await expectNoHorizontalOverflow(panel);
        await expect(panel).toBeInViewport({ ratio: 0.95 });
        await library.keyboard.press("PageDown");
        await expect.poll(() => panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        await library.keyboard.press("Escape");
        await expect(details).toBeFocused();
        await expectNoHorizontalOverflow(main);
        await expect.poll(() => table.evaluate(({ parentElement }) => parentElement.scrollHeight - parentElement.clientHeight)).toBeLessThanOrEqual(1);
        for (const text of [title, author]) {
            const action = row.getByText(text, { exact: true });
            await action.focus();
            await expect(action).toBeInViewport();
            expect(await action.evaluate((el) => {
                const box = el.getBoundingClientRect();
                const cell = el.closest("td, th").getBoundingClientRect();
                return box.top >= cell.top - 1 && box.bottom <= cell.bottom + 1 && box.width <= cell.width + 1;
            })).toBe(true);
        }
    }
});
