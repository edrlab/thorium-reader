import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { openPreface, thoriumWindow } from "../accessibility/fixtures";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { saveDownload, test } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

const accessible = resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub");
const novel = resolve(__dirname, "../customization/profile/thorium_university_press/publications/moby.epub");

async function showDetails(library: Page) {
    await library.getByRole("main").getByRole("button", { name: /Menu.*Accessible EPUB 3/ }).click();
    await library.getByRole("button", { name: "About publication", exact: true }).click();
    const details = library.getByRole("dialog", { name: "About publication" });
    await expect(details).toContainText("Matt Garrish");
    return details;
}

test("Save as preserves the EPUB bytes and leaves the book readable from its details", async ({ desktop }, info) => {
    const { app, library } = desktop;
    await desktop.importBook(accessible);
    await expect(library.getByRole("main").getByText("Accessible EPUB 3", { exact: true }).first()).toBeVisible();
    const details = await showDetails(library);
    const file = info.outputPath("saved.epub");
    await app.evaluate(({ dialog }, filePath) => {
        const save = dialog.showSaveDialog;
        dialog.showSaveDialog = async () => {
            dialog.showSaveDialog = save;
            return { canceled: false, filePath };
        };
    }, file);
    await details.getByRole("button", { name: "Save as", exact: true }).click();
    const original = await readFile(accessible);
    await expect(async () => expect((await readFile(file)).equals(original)).toBe(true)).toPass({ timeout: 10_000 });
    await details.getByRole("button", { name: "Read", exact: true }).press("Enter");
    await expect(details).toBeHidden();
    const reader = await thoriumWindow(app, "reader");
    await openPreface(reader, app);
});

test("edit tags, find the tagged book and cancel then confirm deletion", async ({ desktop }) => {
    const { library } = desktop;
    const main = library.getByRole("main");
    await desktop.importBook(accessible, novel);
    await expect(main.getByText("Moby-Dick", { exact: true }).first()).toBeVisible();
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    await main.getByRole("button", { name: "Grid", exact: true }).click();
    const details = await showDetails(library);
    const tag = details.getByRole("combobox", { name: "Tag", exact: true });
    for (const name of ["For review", "Temporary"]) {
        await tag.fill(name);
        await details.getByRole("button", { name: "Add", exact: true }).click();
        await expect(details.getByRole("link", { name: name.toLowerCase(), exact: true })).toBeVisible();
    }
    await details.getByRole("button", { name: "Edit tag: temporary" }).click();
    await library.getByRole("dialog", { name: "Edit tag: temporary" }).getByRole("button", { name: "Delete" }).click();
    await expect(details.getByRole("link", { name: "temporary" })).toHaveCount(0);
    await details.getByRole("button", { name: "Close", exact: true }).click();
    await expect(details).toBeHidden();
    await library.keyboard.press("Escape");
    await main.getByRole("button", { name: "Add filters" }).click();
    await library.getByRole("combobox", { name: "Filter by Tags" }).fill("review");
    await library.getByRole("option", { name: "For review" }).click();
    await library.keyboard.press("Escape");
    const moby = main.getByRole("button", { name: /Menu.*Moby-Dick/ });
    await expect(moby).toHaveCount(0);
    await expect(main.getByText("Accessible EPUB 3", { exact: true })).toBeVisible();
    await main.getByText("for review", { exact: true }).locator("../..").getByRole("button").click();
    await expect(moby).toBeVisible();

    await showDetails(library);
    await expect(details.getByRole("link", { name: "for review" })).toBeVisible();
    const remove = details.getByRole("button", { name: "Delete", exact: true });
    await remove.click();
    const confirm = library.getByRole("alertdialog", { name: "Delete publication?" });
    await expect(confirm).toHaveAccessibleDescription("Accessible EPUB 3");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(remove).toBeFocused();
    await remove.press("Enter");
    await confirm.getByRole("button", { name: "Yes" }).click();
    await expect(moby).toBeFocused();
    await expect(main.getByText("Accessible EPUB 3", { exact: true })).toHaveCount(0);
});

test("library cards reflow and table columns stay aligned after scrolling", { tag: "@layout" }, async ({ desktop }, info) => {
    const { library } = desktop;
    const main = library.getByRole("main");
    const pdf = info.outputPath("Reference pages.pdf");
    const epub = info.outputPath("ruby.epub");
    await writeSelectionPublication(pdf, "pdf");
    await writeSelectionPublication(epub, "ruby");
    await desktop.importBook(accessible, novel);
    await expect(main.getByRole("button", { name: /^Menu/ })).toHaveCount(2);
    await desktop.importBook(epub, pdf);
    await expect(main.getByRole("button", { name: /^Menu/ })).toHaveCount(4);
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    await main.getByRole("button", { name: "Grid", exact: true }).click();
    const cards = main.locator("#publicationsTableBody > tr > td > div:first-child");
    await expect(cards).toHaveCount(4);

    for (const [width, height, columns] of [[1280, 800, 4], [940, 700, 3]]) {
        await desktop.resize(library, width, height);
        await expect(async () => {
            const sidebar = await box(library.getByRole("navigation", { name: "Bookshelf menu" }));
            const area = await box(main);
            expectBox("Bookshelf menu", sidebar, { x: 0, y: 0, width: 207, height });
            expectBox("Library", area, { x: sidebar.right, y: 0, width: width - sidebar.right, height });
            const rects = await cards.evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
            expect(rects).toHaveLength(4);
            // 26/230px list insets + 4px table padding + 2px card margin.
            rects.forEach((rect, index) => expectBox(`Card ${index + 1} at ${width}px`, rect, {
                x: area.x + 32 + (index % columns) * 210,
                y: area.y + 236 + Math.floor(index / columns) * 434,
                width: 200, height: 400,
            }));
        }).toPass({ timeout: 10_000 });
    }

    await main.getByRole("button", { name: "Table", exact: true }).click();
    const table = main.getByRole("table");
    await expect(table.locator("tbody tr")).toHaveCount(4);
    for (const end of [false, true]) {
        await table.evaluate((el, right) => {
            const scroller = el.parentElement;
            scroller.scrollLeft = right ? scroller.scrollWidth : 0;
        }, end);
        await expect(async () => {
            const { rows, left, right, scroll } = await table.evaluate((el: HTMLTableElement) => {
                const scroller = el.parentElement;
                const left = scroller.getBoundingClientRect().left + scroller.clientLeft;
                return {
                    left, right: left + scroller.clientWidth, scroll: scroller.scrollLeft,
                    rows: Array.from(el.rows, row => Array.from(row.cells, cell => cell.getBoundingClientRect().toJSON())),
                };
            });
            const [headers, ...body] = rows;
            expect(headers.length).toBeGreaterThan(1);
            if (end) {
                expect(scroll).toBeGreaterThan(0);
                expectPx("Last column right edge", headers.at(-1).right, right - 4);
            } else {
                expectPx("First column left edge", headers[0].left, left + 4);
            }
            for (const [i, row] of body.entries()) {
                expect(row).toHaveLength(headers.length);
                expectPx(`Row ${i + 1} top`, row[0].top, rows[i][0].bottom);
                row.forEach((cell, j) => {
                    expectPx(`Row ${i + 1} column ${j + 1} left`, cell.left, headers[j].left);
                    expectPx(`Row ${i + 1} column ${j + 1} right`, cell.right, headers[j].right);
                });
            }
        }).toPass({ timeout: 10_000 });
    }
});

test("search, filter and sort mixed publications in grid and table views", async ({ desktop }, info) => {
    const { library } = desktop;
    const pdf = info.outputPath("Reference pages.pdf");
    await writeSelectionPublication(pdf, "pdf");
    await desktop.importBook(accessible, novel, pdf);
    const main = library.getByRole("main");
    await expect(main.getByText("Reference pages", { exact: true }).first()).toBeVisible();
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    const grid = main.getByRole("button", { name: "Grid", exact: true });
    const list = main.getByRole("button", { name: "Table", exact: true });
    await list.press("Space");
    await expect(list).toHaveAttribute("aria-pressed", "true");
    await grid.press("Space");
    await expect(grid).toHaveAttribute("aria-pressed", "true");
    const books = main.locator("tbody tr");
    await expect(books).toHaveCount(3);
    await desktop.resize(library, 940, 700);
    const search = main.getByRole("searchbox", { name: "Search", exact: true });
    await search.fill(" garrish ");
    await expect(books).toHaveCount(1);
    await expect(books).toContainText("Accessible EPUB 3");
    await search.fill("Does not exist");
    await expect(books).toHaveCount(0);
    await expect(main.locator("#pageSelect")).toBeDisabled();
    await search.fill("");
    await expect(books).toHaveCount(3);

    await main.getByRole("button", { name: "Add sorting" }).click();
    const title = library.getByRole("dialog").getByRole("button", { name: /^Title/ });
    await title.click();
    await expect(title).toHaveAccessibleName("Title (ascending)");
    await library.keyboard.press("Escape");
    await expect(books.first()).toContainText("Accessible EPUB 3");
    await main.getByRole("button", { name: "Add sorting" }).click();
    await title.click();
    await expect(title).toHaveAccessibleName("Title (descending)");
    await library.keyboard.press("Escape");
    await expect(books.first()).toContainText("Reference pages");
    await main.getByRole("button", { name: "Add sorting" }).click();
    await title.press("Enter");
    await expect(title).toHaveAccessibleName("Title");
    await library.keyboard.press("Escape");

    await main.getByRole("button", { name: "Add filters" }).click();
    const format = library.getByRole("combobox", { name: "Filter by Format" });
    await format.fill("PDF");
    await library.getByRole("option", { name: "PDF", exact: true }).click();
    await expect(books).toHaveCount(1);
    await format.fill("");
    await expect(books).toHaveCount(3);
    await format.press("ArrowDown");
    await library.getByRole("option", { name: "PDF", exact: true }).click();
    await library.keyboard.press("Escape");
    await expect(books).toHaveCount(1);
    await expect(books).toContainText("Reference pages");
    await main.locator("strong", { hasText: "PDF" }).locator("../..").getByRole("button").click();
    await expect(books).toHaveCount(3);

    await list.click({ modifiers: ["Shift"] });
    const table = main.getByRole("table");
    await expect(table).toBeVisible();
    const headers = main.getByRole("button", { name: "Select columns to display" });
    await headers.click();
    const description = library.getByRole("checkbox", { name: "Description", exact: true });
    const wasVisible = await description.isChecked();
    await description.press("Space");
    await library.keyboard.press("Escape");
    await expect(table.getByRole("columnheader").filter({ hasText: "Description" })).toHaveCount(wasVisible ? 0 : 1);
    const author = table.getByRole("button", { name: /^Author \(/ });
    await author.click();
    await expect(author).toHaveAccessibleName("Author (ascending)");
    await table.getByText("Matt Garrish", { exact: true }).press("Enter");
    await expect(books).toHaveCount(1);
    await expect(books).toContainText("Accessible EPUB 3");
    const authorSearch = table.getByRole("searchbox", { name: "Search (Author)" });
    await expect(authorSearch).toHaveValue("Matt Garrish");
    await authorSearch.fill("");
    await expect(books).toHaveCount(3);
    await desktop.resize(library, 1280, 800);
    await expect(headers).toBeInViewport({ ratio: 1 });
    await library.getByRole("button", { name: "Home", exact: true }).click();
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    await expect(table).toBeVisible();
    await expect(table.getByRole("columnheader").filter({ hasText: "Description" })).toHaveCount(wasVisible ? 0 : 1);
});

test("submit global and column searches explicitly with screen reader support", async ({ desktop }) => {
    const { library } = desktop;
    await desktop.importBook(accessible, novel);
    const main = library.getByRole("main");
    await expect(main.getByText("Moby-Dick", { exact: true }).first()).toBeVisible();
    await library.getByRole("button", { name: "Application Settings" }).click();
    const optimize = library.getByRole("checkbox", { name: "Enhance screen reader experience" });
    await optimize.press("Space");
    await expect(optimize).toBeChecked();
    await library.keyboard.press("Escape");
    await expect(optimize).toBeHidden();
    await desktop.enableScreenReader();

    await library.keyboard.press("Control+f");
    const search = main.getByRole("searchbox", { name: "Search", exact: true });
    await expect(search).toBeFocused();
    const submit = main.getByRole("button", { name: "Search", exact: true });
    await expect(submit).toBeVisible();
    const rows = main.locator("tbody tr");
    await expect(rows).toHaveCount(2);
    await search.fill("  garrish ");
    await search.press("Enter");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Accessible EPUB 3");
    await search.fill("");
    await submit.click();
    await expect(rows).toHaveCount(2);

    await main.getByRole("button", { name: "Table", exact: true }).click();
    const table = main.getByRole("table");
    const author = table.getByRole("searchbox", { name: "Search (Author)" });
    await author.fill("Melville");
    await author.locator("..").getByRole("button", { name: "Search" }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Moby-Dick");
    await author.fill("");
    await author.press("Enter");
    await expect(rows).toHaveCount(2);
    const tags = table.getByRole("searchbox", { name: "Search (Tags)" });
    await tags.fill("No such tag");
    await tags.press("Enter");
    await expect(rows).toHaveCount(0);
    await tags.fill("");
    await tags.press("Enter");
    await expect(rows).toHaveCount(2);
});

test("finish a book, export notes from its menu and filter the table by metadata", async ({ desktop }, info) => {
    const { library } = desktop;
    const pdf = info.outputPath("Index.pdf");
    await writeSelectionPublication(pdf, "pdf");
    await desktop.importBook(accessible, pdf);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    await desktop.closeReader(reader);
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    const main = library.getByRole("main");
    await main.getByRole("button", { name: "Grid", exact: true }).click();
    const menu = main.getByRole("button", { name: /Menu.*Accessible EPUB 3/ });
    await menu.press("Enter");
    await library.keyboard.down("Shift");
    const folder = library.getByRole("button", { name: "Open directory" });
    await expect(folder).toBeVisible();
    await library.keyboard.up("Shift");
    await expect(folder).toBeHidden();

    const file = info.outputPath("book-notes.annotation");
    await saveDownload(desktop.app, library, file, () => library.getByRole("button", { name: "Export notes" }).click());
    expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({
        type: "AnnotationSet", title: "Accessible EPUB 3", items: [],
        about: { "dc:creator": ["Matt Garrish"], "dc:format": "application/epub+zip" },
    });
    await library.getByRole("button", { name: "Mark as read" }).click();
    await library.keyboard.press("Escape");

    const details = await showDetails(library);
    const tag = details.getByRole("combobox", { name: "Tag", exact: true });
    await tag.fill("Research");
    await details.getByRole("button", { name: "Add", exact: true }).click();
    await expect(details.getByRole("link", { name: "research" })).toBeVisible();
    await details.getByRole("button", { name: "Close", exact: true }).click();
    await library.keyboard.press("Escape");
    await main.getByRole("button", { name: "Table", exact: true }).click();
    const table = main.getByRole("table");
    const rows = table.locator("tbody tr");
    await expect(rows).toHaveCount(2);
    const epub = rows.filter({ hasText: "Accessible EPUB 3" });
    await expect(epub).toContainText("Finished");
    const published = epub.getByTitle(/^2012-02-/);
    await published.press("Enter");
    const year = table.getByRole("searchbox", { name: "Search (Published on)" });
    await expect(year).toHaveValue("2012");
    await expect(rows).toHaveCount(1);
    await year.fill("");
    await expect(rows).toHaveCount(2);
    const accessibility = "Accessibility: Accessible EPUB 3";
    await epub.getByRole("button", { name: accessibility }).click();
    await expect(library.getByRole("dialog", { name: accessibility })).toContainText("WCAG 2.0 Level AA");
    await library.keyboard.press("Escape");
    const metadata = [["Finished", "Progression"], ["EPUB", "Format"], ["English (en)", "Language"], ["research", "Tags"]];
    for (const [label, column] of metadata) {
        await epub.getByTitle(label + " (Search)", { exact: true }).press("Enter");
        await expect(rows).toHaveCount(1);
        const filter = table.getByRole("searchbox", { name: "Search (" + column + ")" });
        await expect(filter).toHaveValue(label);
        await filter.fill("");
        await filter.press("Enter");
        await expect(rows).toHaveCount(2);
    }
    await epub.getByTitle(/O’Reilly.*Search/).press("Enter");
    await expect(rows).toHaveCount(1);
    await published.click();
    await expect(year).toHaveValue("2012");
    // Pointer selection stacks column filters until the user clears them together.
    for (const [label, column] of metadata) {
        await epub.getByTitle(label + " (Search)", { exact: true }).click();
        await expect(table.getByRole("searchbox", { name: "Search (" + column + ")" })).toHaveValue(label);
    }
    const filters = table.getByRole("checkbox", { name: "Search" });
    await filters.press("Enter");
    await expect(rows).toHaveCount(2);
    await main.getByRole("button", { name: "Grid", exact: true }).click();
    await showDetails(library);
    await details.getByRole("link", { name: "research" }).press("Space");
    await expect(details).toBeHidden();
    const tags = table.getByRole("searchbox", { name: "Search (Tags)" });
    await expect(tags).toHaveValue("research");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Accessible EPUB 3");
    await tags.fill("");
    await tags.press("Enter");
    await expect(rows).toHaveCount(2);
});
