import { expect, type Locator, type Page } from "@playwright/test";
import { once } from "node:events";
import { createServer } from "node:http";
import { applyTextSpacing, setAppZoom, test } from "./fixtures";

const title = "Community library and cultural resources for people of all ages";
const author = "Margaret Elizabeth Williams-Stone";
const category = "CollectionsOfRegionalHistoryAndLiterature";
const type = "application/opds+json";

function publication(name: string) {
    return {
        metadata: { title: name, author, identifier: name },
        links: [{ rel: "http://opds-spec.org/acquisition/open-access", href: "/book.epub", type: "application/epub+zip" }],
    };
}

function feed(url: URL) {
    const links = [
        { rel: "self", href: url.href, type },
        { rel: "search", href: url.origin + "/search{?query}", templated: true, type },
        { rel: "http://opds-spec.org/shelf", href: "/shelf", type },
        { rel: "http://opds-spec.org/history", href: "/history", type },
        { rel: "http://opds-spec.org/wishlist", href: "/wishlist", type },
    ];
    if (url.pathname === "/catalog") {
        return {
            metadata: { title }, links,
            navigation: [
                { title: "Loans and holds", href: "/shelf", type },
                { title: category, href: "/resources", type, properties: { numberOfItems: 12345 } },
                ...Array.from({ length: 8 }, (_, index) => ({
                    title: "Genre " + index, href: "/genre/" + index, type, properties: { numberOfItems: index + 1 },
                })),
            ],
        };
    }
    if (url.pathname === "/shelf") {
        return {
            metadata: { title: "Loans and holds" }, links,
            groups: [{
                metadata: { title: "Online resources" },
                links: [{ rel: "self", title: "Online resources", href: "/resources", type }],
                publications: [
                    {
                        metadata: { title: "Borrowed book", author },
                        links: [{ rel: "http://librarysimplified.org/terms/rel/revoke", href: "/revoke", type }],
                    },
                    {
                        metadata: { title: "Reserved book", author },
                        links: [{
                            rel: "http://opds-spec.org/acquisition/borrow", href: "/hold", type,
                            properties: { availability: { state: "reserved" }, cancellable: true },
                        }],
                    },
                    publication("Last book"),
                ],
            }],
        };
    }
    if (url.pathname === "/categories") {
        return {
            metadata: { title: "Categories" }, links,
            groups: [{ metadata: { title: "Regional history" }, publications: [publication("Local history")] }],
        };
    }
    const page = url.searchParams.has("page") ? 2 : 1;
    return {
        metadata: { title: "Online resources", numberOfItems: 4, itemsPerPage: 2, currentPage: page },
        links: page === 1 ? [...links, { rel: "next", href: "/resources?page=2", type }] : links,
        facets: [{ metadata: { title: "Categories" }, links: [{ title: category, href: "/categories", type }] }],
        publications: [publication(url.searchParams.get("query") || "Volume " + page), publication("Anthology " + page)],
    };
}

async function expectReflow(container: Locator) {
    await expect.poll(() => container.evaluate((root) => {
        const regions = root.querySelectorAll<HTMLElement>(
            "#opds_browserResults, .entryNumber, .entryList_ul a, .slider_wrapper, .card_wrapper, .publication_authors, " +
            ".opds_publication_wrapper, [role=search], .modal_dialog_body, .publicationInfo_leftSide",
        );
        return [root, ...Array.from(regions)].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className);
    })).toEqual([]);
}

async function expectLibraryOutline(library: Page, active: string, heading = active) {
    const navigation = library.getByRole("navigation", { name: "Bookshelf menu" });
    await expect(navigation.getByRole("heading")).toHaveCount(0);
    await expect(navigation.getByRole("button", { name: active, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(library.getByRole("heading", { level: 1 })).toHaveAccessibleName(heading);
    await expect(library.getByRole("heading", { level: 3 })).toHaveCount(0);
    await expect(library.getByRole("region", { name: "toolbar" })).toHaveCount(0);
}

async function expectCatalogHeader(main: Locator, current: string, catalogs = "Catalogs", searchName = "Search") {
    const breadcrumb = main.getByRole("navigation", { name: catalogs, exact: true });
    await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText(current);
    if (current !== title) {
        await expect(breadcrumb.getByRole("link", { name: title, exact: true })).toBeVisible();
    }
    const suffix = [catalogs, title, ...(current === title ? [] : [current])].join(" - ");
    await expect.poll(async () => (await main.page().title()).endsWith(suffix)).toBe(true);

    const toggle = main.getByRole("button", { name: searchName, exact: true });
    const input = main.getByRole("search").getByRole("searchbox", { name: searchName, exact: true });
    if (await toggle.getAttribute("aria-expanded") === "false") {
        await toggle.press("Enter");
        await expect(input).toBeFocused();
    }
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(input).toHaveAttribute("placeholder", searchName);
    await toggle.press("Enter");
    await expect(input).toBeHidden();
}

async function expectCatalogContrast(elements: Locator, minimum: number) {
    const measurements = await elements.evaluateAll(nodes => {
        const luminance = (color: string) => {
            const [r, g, b] = color.match(/[\d.]+/g)!.map(Number).map(value => value / 255)
                .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        return nodes.map(node => {
            const style = getComputedStyle(node);
            const swatch = node.matches(".catalog_color_swatch");
            const foreground = luminance(swatch ? style.borderTopColor : style.color);
            const backgrounds = swatch ? style.backgroundImage.match(/rgb\([^)]+\)/g) : [getComputedStyle(node.parentElement).backgroundColor];
            const contrast = backgrounds.map(luminance).map(bg => (Math.max(foreground, bg) + 0.05) / (Math.min(foreground, bg) + 0.05));
            return { color: node.closest<HTMLElement>("[data-color]").dataset.color, contrast };
        });
    });
    expect(new Set(measurements.map(item => item.color)).size).toBe(8);
    for (const { color, contrast } of measurements) {
        expect(Math.min(...contrast), color).toBeGreaterThanOrEqual(minimum);
    }
}

test("OPDS catalogs, shelves and paginated results reflow", async ({ app, library, reader }) => {
    const server = createServer((request, response) => {
        const url = new URL(request.url, "http://" + request.headers.host);
        response.writeHead(200, { "Content-Type": type }).end(JSON.stringify(feed(url)));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
        const address = server.address();
        if (typeof address !== "object" || !address) throw new Error("Missing test server address");
        await reader.getByRole("button", { name: /Close this reading window/ }).click();
        await library.bringToFront();
        const main = library.getByRole("main");
        const navigation = library.getByRole("navigation", { name: "Bookshelf menu" });
        const home = navigation.getByRole("button", { name: "Home", exact: true });
        const catalogs = navigation.getByRole("button", { name: "Catalogs", exact: true });
        await home.press("Enter");
        await expectLibraryOutline(library, "Home");
        await expect(main.getByRole("heading", { level: 2, name: "Recently added" })).toBeVisible();
        await library.getByRole("button", { name: "Skip to content" }).press("Enter");
        await expect(main).toBeFocused();
        await catalogs.press("Enter");
        await expectLibraryOutline(library, "Catalogs");
        await main.getByRole("button", { name: "Add OPDS feed" }).click();
        const dialog = library.getByRole("dialog", { name: "Add OPDS feed" });
        await dialog.getByRole("textbox", { name: "Name:" }).fill(title);
        await dialog.getByRole("textbox", { name: "Link:" }).fill("http://127.0.0.1:" + address.port + "/catalog");
        await dialog.getByRole("button", { name: "Add", exact: true }).click();
        const catalog = main.getByRole("link", { name: title, exact: true });
        await expect(catalog).toBeVisible();
        await applyTextSpacing(library);
        for (const zoom of [4, 2] as const) {
            await library.emulateMedia({ colorScheme: zoom === 4 ? "light" : "dark" });
            await setAppZoom(app, library, zoom);
            await home.press("Enter");
            await expectLibraryOutline(library, "Home");
            await library.keyboard.press("Control+t");
            await expect(navigation).toBeFocused();
            for (const name of ["Home", "All publications", "Catalogs", "Application Settings"]) {
                await library.keyboard.press("Tab");
                const button = navigation.getByRole("button", { name, exact: true });
                await expect(button).toBeFocused();
                await expect(button).toBeInViewport({ ratio: 0.9 });
            }
            await library.keyboard.press("Control+F10");
            await expect(main).toBeFocused();
            await navigation.getByRole("button", { name: "All publications" }).press("Enter");
            await expectLibraryOutline(library, "All publications");
            await catalogs.press("Space");
            await expectLibraryOutline(library, "Catalogs");
            await expect(main.getByRole("heading", { level: 2, name: "My catalogs" })).toBeVisible();
            const list = main.getByRole("list", { name: "My catalogs" });
            await expect(list.locator(":scope > :not(li)")).toHaveCount(0);
            const card = list.getByRole("listitem").filter({ hasText: title });
            await expect(card.getByRole("img")).toHaveCount(0);
            await expect(card.getByRole("button", { name: "Favorite catalog: " + title, exact: true })).toHaveAttribute("aria-pressed", "false");
            const edit = card.getByRole("button", { name: `Edit (${title})`, exact: true });
            await expect(edit).toHaveAttribute("aria-haspopup", "dialog");
            await expect(card.getByRole("button", { name: `Delete (${title})`, exact: true })).toHaveAttribute("aria-haspopup", "dialog");
            await expectReflow(main);
            await expect.poll(() => catalog.evaluate((link) => {
                const label = link.querySelector("p")!;
                const edit = link.parentElement.querySelector(".button_edit")!;
                return label.scrollHeight <= label.clientHeight + 1 && label.getBoundingClientRect().bottom <= edit.getBoundingClientRect().top;
            })).toBe(true);
            await edit.press("Enter");
            const editDialog = library.getByRole("dialog", { name: "Edit OPDS feed" });
            await expect(editDialog).toBeInViewport({ ratio: 0.99 });
            await expectReflow(editDialog);
            const colors = editDialog.getByRole("group", { name: "Catalog color" });
            await expect(colors.getByRole("radio")).toHaveCount(8);
            await expectCatalogContrast(colors.locator(".catalog_color_swatch"), 3);
            for (const name of ["Gray", "Red", "Yellow", "Blue", "Green", "Purple", "Orange", "Pink"]) {
                const radio = colors.getByRole("radio", { name, exact: true });
                await expect(radio).toBeChecked();
                const selected = colors.locator("input:checked + label");
                await expect(selected).toHaveText(name);
                await expect(selected.locator("svg")).toHaveCSS("color", await selected.locator("[data-color]").evaluate(
                    el => getComputedStyle(el).borderTopColor));
                await radio.press("ArrowRight");
            }
            await editDialog.getByRole("button", { name: "Cancel" }).press("Tab");
            const submit = editDialog.getByRole("button", { name: "Edit", exact: true });
            await expect(submit).toBeFocused();
            await expect(submit).toBeInViewport({ ratio: 0.98 });
            await library.keyboard.press("Escape");
            await catalog.press("Enter");
            const results = main.locator("#opds_browserResults");
            await expect(results.getByText(category)).toBeVisible();
            await expectLibraryOutline(library, "Catalogs", title);
            await expectCatalogHeader(main, title);
            await expect(results.getByRole("list").getByRole("listitem")).toHaveCount(10);
            await expect(results.getByRole("link", { name: category + " Number of items 12345", exact: true })).toBeVisible();
            await expectCatalogContrast(results.locator(".numberOfItems"), 4.5);
            await expect(results.getByText("12345", { exact: true })).toBeVisible();
            await expectReflow(main);
            await main.getByRole("button", { name: "Catalog options" }).press("Enter");
            const menu = library.getByRole("menu", { name: "Catalog options" });
            await expect(menu.getByRole("menuitem", { name: "Logout" })).toBeVisible();
            await expect(menu.getByRole("menuitem", { name: "Shelf" })).toBeFocused();
            for (const [key, name] of [["End", "Logout"], ["Home", "Shelf"]]) {
                await library.keyboard.press(key);
                const item = menu.getByRole("menuitem", { name });
                await expect(item).toBeFocused();
                await expect.poll(() => item.evaluate(el => {
                    const rect = el.getBoundingClientRect();
                    const list = el.closest("[role=menu]")!.getBoundingClientRect();
                    return rect.top >= Math.max(0, list.top) && rect.bottom <= Math.min(innerHeight, list.bottom)
                        ? "visible" : [el.textContent, rect.top, rect.bottom, list.top, list.bottom];
                })).toBe("visible");
            }
            await library.keyboard.press("Escape");
            await results.getByRole("link", { name: "Loans and holds" }).press("Enter");
            const shelf = results.getByRole("region", { name: "Online resources" });
            const lastAuthor = shelf.getByRole("button", { name: "Last book " + author }).locator(".publication_authors");
            await expect(lastAuthor).toHaveText(author);
            await expectLibraryOutline(library, "Catalogs", title);
            await expectCatalogHeader(main, "Loans and holds");
            await expect(results.getByRole("heading", { level: 2, name: "Online resources" }).getByRole("link")).toBeVisible();
            await lastAuthor.scrollIntoViewIfNeeded();
            await expect(lastAuthor).toBeInViewport({ ratio: 0.98 });
            await expectReflow(main);
            for (const [book, action] of [["Borrowed book", "Revoke loan"], ["Reserved book", "Cancel hold"]]) {
                const trigger = shelf.getByRole("button", { name: book + " " + author, exact: true });
                await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
                await trigger.press("Enter");
                const info = library.getByRole("dialog", { name: "About publication" });
                await expect(info.getByRole("heading", { level: 1 })).toHaveAccessibleName("About publication");
                const control = info.getByRole("button", { name: action });
                await expect(info).toBeInViewport({ ratio: 0.99 });
                await expectReflow(info);
                await info.locator(".cover_zoom").press("Tab");
                await expect(control).toBeFocused();
                await expect(control).toBeInViewport({ ratio: 0.98 });
                expect(await control.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
                await library.keyboard.press("Escape");
                await expect(trigger).toBeFocused();
            }
            await results.getByRole("link", { name: "Online resources" }).press("Enter");
            const next = results.getByRole("button", { name: "Next", exact: true });
            await expect(results.getByRole("link", { name: category })).toBeVisible();
            await expectLibraryOutline(library, "Catalogs", title);
            await expectCatalogHeader(main, "Online resources");
            await expect(results.getByRole("heading", { level: 2, name: "Categories" })).toBeVisible();
            await expect(results.getByRole("region", { name: "Categories" }).getByRole("list")).toBeVisible();
            const grid = results.getByRole("list").filter({ has: library.getByRole("button", { name: "Volume 1 " + author }) });
            await expect(grid.getByRole("listitem")).toHaveCount(2);
            const volume = grid.getByRole("button", { name: "Volume 1 " + author, exact: true });
            await expect(volume).toHaveAttribute("aria-haspopup", "dialog");
            await volume.press("Space");
            const about = library.getByRole("dialog", { name: "About publication" });
            await expect(about.getByRole("heading", { level: 1 })).toHaveAccessibleName("About publication");
            await library.keyboard.press("Escape");
            await expect(volume).toBeFocused();
            await next.focus();
            await expect(next).toBeInViewport({ ratio: 0.98 });
            await expectReflow(main);
            await library.keyboard.press("Enter");
            await expect(results.getByRole("button", { name: /Volume 2/ })).toBeVisible();
            await main.getByRole("button", { name: "Search", exact: true }).press("Enter");
            const search = main.getByRole("searchbox");
            await expect(search).toBeFocused();
            await expect(search).toBeInViewport({ ratio: 0.98 });
            await search.fill("A new result");
            await search.press("Enter");
            await expect(results.getByRole("button", { name: /A new result/ })).toBeVisible();
            await expectLibraryOutline(library, "Catalogs", title);
            await expectReflow(main);
            await results.getByRole("link", { name: category }).press("Enter");
            await expect(results.getByRole("heading", { name: "Regional history", level: 2 })).toBeVisible();
            await expectLibraryOutline(library, "Catalogs", title);
            await expectCatalogHeader(main, "Categories");
            await expectReflow(main);
            await library.getByRole("button", { name: "Catalogs", exact: true }).press("Enter");
        }
        await navigation.getByRole("button", { name: "Application Settings" }).press("Enter");
        await library.getByRole("combobox", { name: "Language", exact: true }).fill("Français");
        await library.getByRole("option", { name: "Français (French)", exact: true }).click();
        await expect(library.locator("html")).toHaveAttribute("lang", "fr");
        await library.keyboard.press("Escape");
        await catalog.press("Enter");
        await expectCatalogHeader(main, title, "Mes catalogues", "Rechercher");
        await expect(main.getByRole("link", { name: category + " Nombre d'articles 12345", exact: true })).toBeVisible();
        await setAppZoom(app, library, 4);
        await expectReflow(main);
        const options = main.getByRole("button", { name: "Options du catalogue" });
        await options.press("Enter");
        const menu = library.getByRole("menu", { name: "Options du catalogue" });
        await expect(menu.getByRole("menuitem", { name: "Étagère" })).toBeFocused();
        await library.keyboard.press("ArrowDown");
        await expect(menu.getByRole("menuitem", { name: "Liste de souhaits" })).toBeFocused();
        await expectReflow(menu);
        await library.keyboard.press("Escape");
        await expect(options).toBeFocused();
        await main.getByRole("link", { name: "Loans and holds" }).press("Enter");
        await expectCatalogHeader(main, "Loans and holds", "Mes catalogues", "Rechercher");
        const trigger = main.getByRole("button", { name: "Reserved book " + author, exact: true });
        await trigger.press("Enter");
        const info = library.getByRole("dialog", { name: "À propos", exact: true });
        await info.locator(".cover_zoom").press("Tab");
        const action = info.getByRole("button", { name: "Annuler la réservation" });
        await expect(action).toBeFocused();
        await expect(action).toBeInViewport({ ratio: 0.98 });
        expect(await action.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
        await expectReflow(info);
        await library.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
    } finally {
        server.close();
    }
});
