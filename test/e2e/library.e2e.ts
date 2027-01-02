import { expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { openPreface, thoriumWindow } from "../accessibility/fixtures";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { saveDownload, test } from "./fixtures";
import { box, expectBox, expectPx, expectRestoredPixels } from "./layout";

const accessible = resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub");
const novel = resolve(__dirname, "../customization/profile/thorium_university_press/publications/moby.epub");

async function showDetails(library: Page) {
    await library.getByRole("main").getByRole("button", { name: /Menu.*Accessible EPUB 3/ }).click();
    await library.getByRole("button", { name: "About publication", exact: true }).click();
    const details = library.getByRole("dialog", { name: "About publication" });
    await expect(details).toContainText("Matt Garrish");
    return details;
}

test("the empty library reflows at both breakpoints and restores the original artwork", { tag: "@layout" }, async ({ desktop }, info) => {
    const { library } = desktop;
    const main = library.getByRole("main");
    const empty = main.locator(".noPublications_container");
    const prompt = empty.locator(".noPublications_text");
    const summary = empty.locator("summary");
    await desktop.resize(library, 1100, 760);
    await expect(summary).toBeVisible();
    await library.evaluate(async () => { await document.fonts.ready; });
    const original = await empty.screenshot({ animations: "disabled" });

    for (const [width, height, w, h, offset] of [[1100, 760, 500, 500, 320], [940, 700, 400, 400, 250], [700, 600, 400, 300, 250]]) {
        await desktop.resize(library, width, height);
        await expect(async () => {
            const [pane, illustration, icon, text] = await Promise.all([
                box(main), box(empty), box(empty.locator(".emptyLibraryIcon")), box(prompt),
            ]);
            // Exclude the library's scrollbar from the centering area.
            const contentWidth = await main.evaluate(el => el.clientWidth);
            expectBox("Empty library", illustration, {
                x: pane.x + (contentWidth - w) / 2, y: height * 0.45 - h / 2, width: w, height: h,
            });
            expectPx("Book illustration left", icon.x, illustration.x - 20);
            expectPx("Book illustration top", icon.y, illustration.y + 20);
            expectPx("Drop prompt top", text.y, illustration.y + offset);
            expectPx("Drop prompt center", text.centerX, illustration.centerX);
        }, `Empty library at ${width}px`).toPass({ timeout: 10_000 });
    }

    await summary.click();
    const formats = empty.locator(".summary_content");
    await expect(formats).toContainText(".epub");
    const expanded = await box(formats);
    const toggle = await box(summary);
    expectPx("Supported formats top gap", expanded.y - toggle.bottom, 40);
    expectPx("Supported formats width", expanded.width, toggle.width);
    await summary.click();
    await expect(formats).toBeHidden();
    await desktop.resize(library, 1100, 760);
    await main.getByRole("button", { name: "Import publication" }).focus();
    await expectRestoredPixels(info, empty, original);
});

test("publication actions flip above the card and below the first table row", { tag: "@layout" }, async ({ desktop }) => {
    const { library } = desktop;
    const main = library.getByRole("main");
    await desktop.resize(library, 1100, 760);
    await desktop.importBook(accessible);
    await expect(main.getByRole("button", { name: /Menu.*Accessible EPUB 3/ })).toBeVisible();
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    const menu = library.locator('[data-trigger="DialogTrigger"]');
    for (const [view, name, placement] of [["Grid", /Menu.*Accessible EPUB 3/, "top"], ["Table", /Actions.*Accessible EPUB 3/, "bottom"]] as const) {
        await main.getByRole("button", { name: view, exact: true }).click();
        const trigger = main.getByRole("button", { name });
        await trigger.scrollIntoViewIfNeeded();
        const anchor = await box(trigger);
        await trigger.click();
        await expect(menu).toHaveAttribute("data-placement", placement);
        await expect(async () => {
            const [popup, first, arrow] = await Promise.all([
                box(menu), box(menu.getByRole("button", { name: "About publication", exact: true })),
                box(menu.locator(".react-aria-OverlayArrow svg")),
            ]);
            expectPx(view + " menu right", popup.right, anchor.right);
            expectPx(view + " menu gap", placement === "top" ? anchor.y - popup.bottom : popup.y - anchor.bottom, 10);
            expectPx(view + " menu arrow", arrow.centerX, anchor.centerX);
            expectBox(view + " first action", first, {
                x: popup.x + 1, y: popup.y + (placement === "top" ? 1 : 2), width: 180, height: 40,
            });
        }).toPass({ timeout: 10_000 });
        await library.keyboard.press("Escape");
        await expect(menu).toBeHidden();
        await expect(trigger).toBeFocused();
    }
});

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

test("publication details, enlarged cover and delete confirmation align at both window sizes", { tag: "@layout" }, async ({ desktop }) => {
    const { library } = desktop;
    await desktop.importBook(accessible);
    const details = await showDetails(library);
    const zoom = details.getByRole("button", { name: "Enlarge cover image" });
    const enlarged = library.getByRole("dialog", { name: "cover image" });
    const image = enlarged.getByRole("img", { name: "cover image" });
    const remove = details.getByRole("button", { name: "Delete", exact: true });
    const confirm = library.getByRole("alertdialog", { name: "Delete publication?" });
    const cancel = confirm.getByRole("button", { name: "Cancel" });

    for (const [width, height, dialogWidth] of [[1160, 680, 776], [760, 640, 700]]) {
        await desktop.resize(library, width, height);
        const bounds = { x: (width - dialogWidth) / 2, y: 30, width: dialogWidth, height: height - 60 };
        await expect(async () => {
            const [dialog, heading, close, cover, title, read] = await Promise.all([
                box(details), box(details.getByRole("heading", { name: "About publication", level: 1 })),
                box(details.getByRole("button", { name: "Close", exact: true })), box(zoom),
                box(details.getByRole("heading", { name: "Accessible EPUB 3", exact: true })),
                box(details.getByRole("button", { name: "Read", exact: true })),
            ]);
            expectBox("Publication details", dialog, bounds);
            expectBox("Close", close, { x: dialog.right - 51, y: dialog.y + 11, width: 30, height: 30 });
            expectPx("Header left", heading.x, dialog.x + 31);
            expectPx("Header vertical alignment", heading.centerY, close.centerY);
            // The cover has a 1px frame, with 20px between the frame and the metadata column.
            expectPx("Cover left", cover.x, dialog.x + 22);
            expectPx("Cover top", cover.y, dialog.y + 63);
            expectPx("Book title left", title.x, cover.right + 21);
            expectPx("Book title top", title.y, dialog.y + 72);
            expectBox("Read below cover", read, { x: cover.x - 1, y: cover.bottom + 26, width: cover.width + 2, height: 26 });
        }).toPass({ timeout: 10_000 });

        await zoom.click();
        await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
        await expect(async () => {
            const dialog = await box(enlarged);
            expectBox("Enlarged cover dialog", dialog, bounds);
            expectBox("Cover image below header", await box(image), {
                x: dialog.x + 1, y: dialog.y + 62, width: dialog.width - 2, height: dialog.height - 63,
            });
        }).toPass({ timeout: 10_000 });
        await library.keyboard.press("Escape");
        await expect(enlarged).toBeHidden();

        await remove.click();
        await expect(confirm).toHaveAccessibleDescription("Accessible EPUB 3");
        await expect(async () => {
            const [dialog, heading, description, abort, yes] = await Promise.all([
                box(confirm), box(confirm.getByRole("heading", { name: "Delete publication?" })),
                box(confirm.getByText("Accessible EPUB 3", { exact: true })),
                box(cancel), box(confirm.getByRole("button", { name: "Yes" })),
            ]);
            expectPx("Confirmation width", dialog.width, 552);
            expectPx("Confirmation center X", dialog.centerX, width / 2);
            expectPx("Confirmation center Y", dialog.centerY, height / 2);
            expectPx("Confirmation heading left", heading.x, dialog.x + 26);
            expectPx("Confirmation heading top", heading.y, dialog.y + 26);
            expectPx("Description to actions", abort.y - description.bottom, 20);
            expectBox("Yes", yes, { x: dialog.right - 126, y: dialog.bottom - 56, width: 100, height: 30 });
            expectBox("Cancel", abort, { x: yes.x - 110, y: yes.y, width: 100, height: 30 });
        }).toPass({ timeout: 10_000 });
        await cancel.click();
        await expect(remove).toBeFocused();
    }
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
            const toolbar = await box(main.locator(".allBooks_header_navigation"));
            if (columns === 4) {
                const wrapper = main.locator(".allBook_table_wrapper");
                expect(await wrapper.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
                expect(rects[0].y).toBeLessThanOrEqual(237);
            }
            // The toolbar wraps. Keep the 10px gap, 4px table padding and 2px card margin.
            rects.forEach((rect, index) => expectBox(`Card ${index + 1} at ${width}px`, rect, {
                x: area.x + 36 + (index % columns) * 210,
                y: toolbar.bottom + 16 + Math.floor(index / columns) * 434,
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

test("sorting, filters and format suggestions open against their triggers", { tag: "@layout" }, async ({ desktop }, info) => {
    const { library } = desktop;
    const main = library.getByRole("main");
    const pdf = info.outputPath("Reference pages.pdf");
    await writeSelectionPublication(pdf, "pdf");
    await desktop.importBook(accessible, pdf);
    await expect(main.getByRole("button", { name: /^Menu/ })).toHaveCount(2);
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    await main.getByRole("button", { name: "Grid", exact: true }).click();
    await desktop.resize(library, 940, 700);

    const popover = library.locator('[data-trigger="DialogTrigger"]');
    const dialog = popover.getByRole("dialog");
    for (const name of ["Add sorting", "Add filters"]) {
        const trigger = main.getByRole("button", { name });
        await expect(trigger).toBeVisible();
        const anchor = await box(trigger);
        await trigger.click();
        await expect(popover).toHaveAttribute("data-placement", "bottom");
        const sorting = name === "Add sorting";
        const rows = sorting ? dialog.getByRole("listitem").getByRole("button") : dialog.getByRole("combobox");
        await expect(rows).toHaveCount(4);
        const controls = await rows.all();
        await expect(async () => {
            const [outer, content, ...items] = await Promise.all([box(popover), box(dialog), ...controls.map(box)]);
            expectPx(name + " gap below trigger", outer.y - anchor.bottom, 5);
            expectPx(name + " right edge", outer.right, anchor.right - 10);
            expectPx(name + " content left inset", content.x - outer.x, 11);
            expectPx(name + " content right inset", outer.right - content.right, 11);
            expectPx(name + " content top inset", content.y - outer.y, sorting ? 6 : 21);
            items.forEach((item, index) => {
                const row = `${name} row ${index + 1}`;
                expectPx(row + " left", item.x, content.x + (sorting ? 10 : 3));
                expectPx(row + " height", item.height, sorting ? 30 : 24);
                expectPx(row + " spacing", item.y - items[0].y, index * (sorting ? 40 : 56));
            });
        }).toPass({ timeout: 10_000 });
        if (!sorting) {
            const format = dialog.getByRole("combobox", { name: "Filter by Format" });
            await format.fill("PDF");
            const option = library.getByRole("option", { name: "PDF", exact: true });
            await expect(async () => {
                const [field, suggestion] = await Promise.all([box(format), box(option)]);
                expectPx("Format suggestion left", suggestion.x, field.x - 2);
                expectPx("Format suggestion top", suggestion.y, field.bottom + 15);
                // The 266px trigger width now includes the popover's two 1px borders.
                expectPx("Format suggestion width", suggestion.width, 264);
            }).toPass({ timeout: 10_000 });
            await option.click();
        }
        await library.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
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
