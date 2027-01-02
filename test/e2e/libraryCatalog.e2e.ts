import { expect, type Page } from "@playwright/test";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import type { TAction as ApiRequest } from "readium-desktop/common/redux/actions/api/request";
import { captureBrowserLinks, test as desktopTest } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

const feedType = "application/opds+json";
const publicationType = "application/opds-publication+json";
const manifestType = "application/webpub+json";
const certificationLinks = ["https://city.invalid/certifier", "https://city.invalid/credentials", "https://city.invalid/report"];
const webBook = { "@type": "http://schema.org/Book", title: "Two chapters", language: "en", identifier: "urn:fixture:two" };
const links = [
    { rel: "start", href: "/catalog", type: feedType },
    { rel: "search", href: "/find{?query}", templated: true, type: feedType },
    { rel: "profile", href: "/account", type: "application/opds-profile+json" },
    { rel: "http://opds-spec.org/shelf", href: "/shelf", type: feedType },
    { rel: "http://opds-spec.org/history", href: "/history", type: feedType },
    { rel: "http://opds-spec.org/wishlist", href: "/wishlist", type: feedType },
];

function book(title: string, state = "available") {
    return {
        metadata: { title, identifier: "urn:fixture:" + title, author: [{ name: "Library staff" }] },
        links: [{
            rel: "http://opds-spec.org/acquisition/borrow",
            type: publicationType,
            href: state === "available" ? "/loan" : "/hold",
            properties: {
                availability: { state }, copies: { total: 3, available: state === "available" ? 1 : 0 },
                ...(state === "reserved" ? { cancellable: true, holds: { total: 3, position: 2 } } : {}),
            },
        }],
    };
}

const test = desktopTest.extend<{ catalog: { url: string; requests: string[] } }>({
    catalog: async ({}, use) => {
        const requests: string[] = [];
        let reserved = false;
        const server = createServer((request, response) => {
            const url = new URL(request.url!, "http://127.0.0.1");
            const path = url.pathname;
            const key = request.method + " " + path;
            requests.push(key);
            const json = (body: object, type = feedType, status = 200) =>
                response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }).end(JSON.stringify(body));
            if (path === "/catalog") {
                json({
                    metadata: { title: "City library" }, links,
                    navigation: [
                        { title: "New releases", href: "/page/1", type: feedType, properties: { numberOfItems: 2 } },
                        { title: "Web books", href: "/web", type: feedType },
                        { title: "Maritime collection", href: "/maritime", type: feedType },
                        { title: "Service status", href: "/error", type: feedType },
                    ],
                });
            } else if (path === "/maritime") {
                const edition = book("Moby-Dick in translation");
                json({
                    metadata: { title: "Maritime collection" }, links,
                    publications: [{
                        ...edition,
                        metadata: {
                            ...edition.metadata, language: ["en", "fr"], duration: 3661, numberOfPages: 350,
                            author: [{ name: "Herman Melville", links: [{ href: "/author?page=2", type: feedType }] }],
                            subject: [{ name: "Voyages", links: [{ href: "/voyages", type: feedType }] }],
                            description: "<p>Parallel English and French text with discussion notes.</p>".repeat(12),
                            accessibility: {
                                feature: ["tableOfContents", "transcript"], hazard: ["none"],
                                conformsTo: ["EPUB Accessibility 1.1 - WCAG 2.2 Level AA"],
                                certification: {
                                    certifiedBy: ["City library", certificationLinks[0]],
                                    credential: [certificationLinks[1]], report: [certificationLinks[2]],
                                },
                                summary: "Includes multilingual audio transcripts.",
                            },
                        },
                        images: [
                            { rel: "http://opds-spec.org/image/thumbnail", href: "/unavailable.png", type: "image/png" },
                            { rel: "http://opds-spec.org/image", href: "/cover.png", type: "image/png" },
                        ],
                    }],
                });
            } else if (path === "/cover.png") {
                const cover = resolve(__dirname, "../customization/profile/thorium_university_press/publications/moby.png");
                response.writeHead(200, { "Content-Type": "image/png" }).end(readFileSync(cover));
            } else if (path === "/author") {
                const page = Number(url.searchParams.get("page"));
                // Some catalogs omit previous and first links on numbered pages.
                json({ metadata: { title: "Herman Melville", currentPage: page, itemsPerPage: 1, numberOfItems: 2 },
                    links, publications: [book(page === 2 ? "White Jacket" : "Typee")] });
            } else if (path === "/voyages") {
                json({ metadata: { title: "Voyages" }, links, publications: [book("Sea log")] });
            } else if (path === "/web") {
                json({
                    metadata: { title: "Web books" }, links,
                    publications: [{
                        metadata: webBook, links: [{ rel: "http://opds-spec.org/acquisition/open-access",
                            href: "/manifest.json", type: manifestType }],
                    }],
                });
            } else if (path === "/manifest.json") {
                json({
                    "@context": "https://readium.org/webpub-manifest/context.jsonld", metadata: webBook,
                    links: [{ rel: "self", href: "http://" + request.headers.host + path, type: manifestType }],
                    readingOrder: ["first.xhtml", "second.xhtml"].map(href => ({ href, type: "application/xhtml+xml" })),
                }, manifestType);
            } else if (path.endsWith(".xhtml")) {
                const chapter = '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Test</title></head><body>' +
                    path + " ".repeat(128 * 1024) + "</body></html>";
                response.writeHead(200, { "Content-Type": "application/xhtml+xml", "Content-Length": chapter.length });
                if (request.method === "HEAD") response.end();
                else if (requests.filter(item => item === key).length === 1) {
                    // Hold each transfer at half its size until the user cancels the batch.
                    response.write(chapter.slice(0, 64 * 1024));
                    response.once("close", () => requests.push("ABORT " + path));
                } else response.end(chapter);
            } else if (path.startsWith("/page/")) {
                const first = path === "/page/1";
                json({
                    metadata: { title: "New releases", numberOfItems: 2, itemsPerPage: 1, currentPage: first ? 1 : 2 },
                    links: [...links, ...(first ? ["next", "last"] : ["previous", "first"]).map(rel =>
                        ({ rel, href: first ? "/page/2" : "/page/1", type: feedType }))],
                    publications: [book(first ? "First novel" : "Second novel")],
                });
            } else if (path === "/find") {
                json({ metadata: { title: "Search results" }, links, publications: [book("Result for " + url.searchParams.get("query"))] });
            } else if (path === "/account") {
                json({ name: "Test reader", email: "reader@example.invalid", loans: { available: 2 }, holds: { available: 1 } },
                    "application/opds-profile+json");
            } else if (path === "/shelf") {
                json({ metadata: { title: "Shelf" }, links, publications: [book("Waiting list", reserved ? "reserved" : "unavailable")] });
            } else if (path === "/wishlist" || path === "/history") {
                json({ metadata: { title: path.slice(1) }, links, publications: path === "/wishlist" ? [book("A favorite")] : [] });
            } else if (path === "/hold" && requests.filter(item => item === key).length > 1) {
                reserved = request.method === "GET";
                if (reserved) json(book("Waiting list", "reserved"), publicationType);
                else response.writeHead(204).end();
            } else if (path === "/loan") {
                json({
                    metadata: { title: "Loan confirmed" },
                    links: [{ rel: "http://opds-spec.org/acquisition", href: "/item.epub", type: "application/epub+zip" }],
                }, publicationType);
            } else {
                json({ title: "Catalog undergoing maintenance", detail: "Try again tomorrow", status: 503 }, "application/problem+json", 503);
            }
        });
        server.listen(0, "127.0.0.1");
        try {
            await once(server, "listening");
            const address = server.address();
            if (!address || typeof address === "string") throw new Error("Missing OPDS fixture port");
            await use({ url: "http://127.0.0.1:" + address.port + "/catalog", requests });
        } finally {
            server.close();
            server.closeAllConnections();
        }
    },
});

async function addCatalog(library: Page, url: string) {
    await library.getByRole("button", { name: "Catalogs", exact: true }).click();
    await library.getByRole("button", { name: "Add OPDS feed" }).click();
    const dialog = library.getByRole("dialog");
    const add = dialog.getByRole("button", { name: "Add", exact: true });
    await expect(add).toBeDisabled();
    await dialog.getByLabel("Name:").fill("City library");
    await dialog.getByLabel("Link:").fill(url);
    await dialog.getByRole("radio", { name: "Blue", exact: true }).press("Space");
    await dialog.getByRole("button", { name: "What Is OPDS?" }).click();
    await expect(dialog.getByRole("link", { name: "OPDS official website" })).toBeVisible();
    await add.click();
    return library.getByRole("link", { name: "City library", exact: true });
}

async function catalogMenu(library: Page, name: string) {
    await library.getByRole("button", { name: "Catalog options" }).click();
    await library.getByRole("menuitem", { name, exact: true }).click();
}

test("OPDS navigation cards reflow below the collapsible search field", { tag: "@layout" }, async ({ desktop, catalog }) => {
    const { library } = desktop;
    await desktop.resize(library, 1220, 780);
    await (await addCatalog(library, catalog.url)).click();
    const results = library.locator("#opds_browserResults");
    const cards = results.getByRole("listitem");
    const sidebar = library.getByRole("navigation", { name: "Bookshelf menu" });
    const nav = library.getByRole("navigation", { name: "Catalogs", exact: true });
    const form = library.locator("#opdsSearchForm");
    const input = form.getByRole("searchbox", { name: "Search" });
    const toggle = library.getByRole("button", { name: "Search", exact: true });
    await expect(cards).toHaveCount(4);
    await expect(input).toBeVisible();
    const entries = await cards.all();
    for (const [width, height, columns] of [[1220, 780, 3], [760, 700, 2]]) {
        await desktop.resize(library, width, height);
        await expect(async () => {
            const [menu, pane, breadcrumb, search, ...items] = await Promise.all([
                box(sidebar), box(results), box(nav), box(columns === 3 ? form : toggle), ...entries.map(box),
            ]);
            // Card offsets can already be correct while the sidebar is still collapsing.
            expectPx("Bookshelf menu width", menu.width, columns === 3 ? 207 : 73);
            expectPx("Results left inset", pane.x - menu.right, 32);
            expectPx("Breadcrumb to search gap", search.x - breadcrumb.right, 24);
            expectPx("Search alignment", search.centerY, breadcrumb.centerY);
            expectPx("Search width", search.width, columns === 3 ? 340 : 36);
            items.forEach((rect, index) => expectBox("Catalog entry " + (index + 1), rect, {
                x: pane.x + (index % columns) * 270, y: pane.y + 10 + Math.floor(index / columns) * 76,
                width: 250, height: 56,
            }));
        }).toPass({ timeout: 10_000 });
    }

    const collapsed = await box(results);
    await toggle.click();
    await expect(input).toBeFocused();
    await expect(async () => {
        const [button, breadcrumb, search, field, pane] = await Promise.all([box(toggle), box(nav), box(form), box(input), box(results)]);
        expectPx("Second search row", search.y - button.bottom, 16);
        expectPx("Full-width search left", search.x, breadcrumb.x);
        expectPx("Full-width search right", search.right, button.right);
        expectPx("Search icon inset", field.x - search.x, 33);
        expectPx("Search input center", field.centerY, search.centerY);
        expectPx("Results below search bar", pane.y - search.bottom, 15 + 40 + 2);
    }).toPass({ timeout: 10_000 });
    await input.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(async () => {
        expectBox("Results after collapsing search", await box(results), collapsed);
    }).toPass({ timeout: 10_000 });
});

test("catalog options align to the trigger and open a centered account dialog", { tag: "@layout" }, async ({ desktop, catalog }) => {
    const { library } = desktop;
    await (await addCatalog(library, catalog.url)).click();
    await expect(library.getByRole("link", { name: "New releases" })).toBeVisible();
    const options = library.getByRole("button", { name: "Catalog options" });
    const menu = library.getByRole("menu", { name: "Catalog options" });
    const profile = menu.getByRole("menuitem", { name: "User profile" });
    const account = library.getByRole("dialog", { name: "Account" });
    for (const [width, height] of [[1220, 780], [760, 700]]) {
        await desktop.resize(library, width, height);
        const trigger = await box(options);
        await options.click();
        await expect(profile).toBeVisible();
        await expect(async () => {
            const [panel, history, user, icon, label] = await Promise.all([
                box(menu), box(menu.getByRole("menuitem", { name: "History" })), box(profile),
                box(profile.locator("svg")), box(profile.getByText("User profile", { exact: true })),
            ]);
            expectPx("Options width", panel.width, 220);
            expectPx("Options right edge", panel.right, trigger.right);
            expectPx("Options below trigger", panel.y - trigger.bottom, 11);
            expectBox("Profile row", user, { x: panel.x + 1, y: history.bottom, width: 218, height: 40 });
            expectPx("Profile icon center", icon.centerY, user.centerY);
            expectPx("Profile label center", label.centerY, user.centerY);
            expectPx("Icon to label gap", label.x - icon.right, 10);
        }).toPass({ timeout: 10_000 });
        await profile.click();
        await expect(account).toContainText("Test reader");
        await expect(menu).toBeHidden();
        await expect(async () => {
            const [modal, title, email, loans, holds, close] = await Promise.all([
                box(account.locator("..")), box(account.getByRole("heading", { name: "Account" })),
                box(account.getByText("reader@example.invalid")), box(account.getByText("Loans: Available: 2")),
                box(account.getByText("Holds: Available: 1")), box(account.getByRole("button", { name: "Close" })),
            ]);
            expectPx("Account center X", modal.centerX, width / 2);
            expectPx("Account center Y", modal.centerY, height / 2);
            expectPx("Account width", modal.width, 480);
            for (const row of [title, email, loans, holds, close]) {
                expectPx("Account left inset", row.x - modal.x, 29);
            }
            expectPx("Loan and hold row spacing", holds.y - loans.bottom, 12);
            expect(close.bottom).toBeLessThan(modal.bottom);
        }).toPass({ timeout: 10_000 });
        await account.getByRole("button", { name: "Close" }).click();
        await expect(account).toBeHidden();
    }
});

test("OPDS pagination stays centered below results when changing pages and resizing", { tag: "@layout" }, async ({ desktop, catalog }) => {
    const { library } = desktop;
    await (await addCatalog(library, catalog.url)).click();
    await library.getByRole("link", { name: "New releases" }).click();
    const results = library.locator("#opds_browserResults");
    const grid = results.locator("#card_wrapper");
    const arrows = ["First", "Previous", "Next", "Last"].map(name => results.getByRole("button", { name, exact: true }));
    for (const [width, height, page, title] of [[1220, 780, 1, "First novel"], [760, 700, 2, "Second novel"]] as const) {
        await desktop.resize(library, width, height);
        if (page === 2) await arrows[2].click();
        await expect(grid.getByRole("button", { name: title })).toBeVisible();
        const counter = results.getByText(page + " / 2", { exact: true });
        await expect(async () => {
            const [area, card, indicator, first, previous, next, last] = await Promise.all([
                box(grid), box(grid.locator(":scope > div").first()), box(counter), ...arrows.map(box),
            ]);
            expectBox("Publication card", card, { x: area.x + 2, y: area.y + 2, width: 200, height: 400 });
            expectPx("Page number center", indicator.centerX, area.centerX);
            expectPx("Page number below grid", indicator.y, area.bottom);
            expectPx("Page number height", indicator.height, 32);
            for (const [name, button, x] of [
                ["First", first, indicator.x - 60], ["Previous", previous, indicator.x - 30],
                ["Next", next, indicator.right], ["Last", last, indicator.right + 30],
            ] as const) {
                expectBox(name, button, { x, y: indicator.y, width: 30, height: 32 });
            }
        }).toPass({ timeout: 10_000 });
    }
    await arrows[1].click();
    await expect(grid.getByRole("button", { name: /First novel/ })).toBeVisible();
});

test("browse an OPDS feed, page in both directions, search with special characters and handle service errors", async ({ desktop, catalog }) => {
    const { library } = desktop;
    await desktop.resize(library, 1220, 780);
    const home = await addCatalog(library, catalog.url);
    await home.press("Space");
    const releases = library.getByRole("link", { name: "New releases" });
    await releases.press("Space");
    const first = library.getByRole("button", { name: /First novel/ });
    const second = library.getByRole("button", { name: /Second novel/ });
    await expect(first).toBeVisible();
    for (const [label, expected] of [["Next", second], ["Previous", first], ["Last", second], ["First", first]] as const) {
        await library.locator("#opds_browserResults").getByRole("button", { name: label, exact: true }).click();
        await expect(expected).toBeVisible();
    }
    await first.click();
    const dialog = library.getByRole("dialog");
    await dialog.getByRole("button", { name: "Borrow publication" }).click();
    await expect(dialog).toContainText("Loan confirmed");
    await expect(dialog.getByRole("button", { name: /Import.*EPUB/ })).toBeEnabled();
    await library.keyboard.press("Escape");

    const query = "École & art";
    const field = library.getByRole("searchbox", { name: "Search" });
    await field.fill(query);
    await field.press("Enter");
    await expect(library.getByRole("button", { name: /Result for École & art/ })).toBeVisible();
    await expect(field).toHaveValue(query);
    await catalogMenu(library, "Home");
    await library.getByRole("link", { name: "Service status" }).click();
    await expect(library.getByText(/Catalog undergoing maintenance/).first()).toBeVisible();
    expect(catalog.requests.filter(request => request === "GET /loan")).toHaveLength(1);
});

test("show catalog account limits, recover from hold and cancellation failures and refresh the shelf", async ({ desktop, catalog }) => {
    const { library } = desktop;
    await (await addCatalog(library, catalog.url)).click();
    await expect(library.getByRole("link", { name: "New releases" })).toBeVisible();
    await catalogMenu(library, "User profile");
    const account = library.getByRole("dialog", { name: "Account" });
    await expect(account).toContainText("Test reader");
    await expect(account).toContainText("Loans: Available: 2");
    await expect(account).toContainText("Holds: Available: 1");
    await library.keyboard.press("Escape");
    await catalogMenu(library, "Wishlist");
    await expect(library.getByRole("button", { name: /A favorite/ })).toBeVisible();
    await catalogMenu(library, "History");
    await expect(library.getByText("No publication found").first()).toBeVisible();
    await catalogMenu(library, "Shelf");
    const bookCard = library.getByRole("button", { name: /Waiting list/ });
    await bookCard.click();
    const details = library.getByRole("dialog");
    const place = details.getByRole("button", { name: "Place a hold" });
    await place.click();
    await expect(details.getByRole("alert")).toContainText("Error accessing feed");
    await place.click();
    await expect(details.getByText("Reserved", { exact: true })).toBeVisible();
    const cancel = details.getByRole("button", { name: "Cancel hold" });
    await cancel.click();
    await expect(details.getByRole("alert")).toContainText("Unable to cancel this hold");
    await cancel.click();
    await expect(details).toBeHidden();
    await bookCard.click();
    await expect(place).toBeVisible();
    expect(catalog.requests.filter(key => key.endsWith(" /hold"))).toEqual(["GET /hold", "GET /hold", "DELETE /hold", "DELETE /hold"]);
});

test.fixme("TODO #4319: a favorite toggle requests the catalog list only once", async ({ desktop, catalog }) => {
    const { library, app } = desktop;
    await expect(await addCatalog(library, catalog.url)).toBeVisible();
    const win = await app.browserWindow(library);
    const requests = await win.evaluateHandle(window => {
        const methods: string[] = [];
        window.webContents.ipc.on("SYNC", (_event: Electron.IpcMainEvent, message: { payload: { action: ApiRequest } }) => {
            const action = message?.payload?.action;
            const api = action?.meta?.api;
            if (action?.type === "API_REQUEST" && api?.moduleId === "opds" &&
                (api.methodId === "setFeedFavorite" || api.methodId === "findAllFeeds")) {
                methods.push(api.methodId);
            }
        });
        return methods;
    });
    const favorite = library.getByRole("button", { name: "Favorite catalog: City library" });
    await favorite.click();
    await expect(favorite).toHaveAttribute("aria-pressed", "true");
    expect(await requests.jsonValue()).toEqual(["setFeedFavorite", "findAllFeeds"]);
});

test.fixme("TODO #4318: reopening the feed editor discards cancelled edits and shows the saved favorite", async ({ desktop, catalog }) => {
    const { library } = desktop;
    const link = await addCatalog(library, catalog.url);
    const card = library.getByRole("listitem").filter({ has: link });
    const favorite = card.getByRole("button", { name: "Favorite catalog: City library" });
    await favorite.click();
    await expect(favorite).toHaveAttribute("aria-pressed", "true");
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = library.getByRole("dialog", { name: "Edit OPDS feed" });
    await expect(edit.getByRole("button", { name: "Remove from favorites" })).toBeVisible();
    await edit.getByLabel("Name:").fill("Unsaved draft");
    await edit.getByRole("button", { name: "Cancel" }).click();
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(edit.getByLabel("Name:")).toHaveValue("City library");
    await expect(edit.getByLabel("Link:")).toHaveValue(catalog.url);
    await expect(edit.getByRole("radio", { name: "Blue", exact: true })).toBeChecked();
    await edit.getByRole("button", { name: "Remove from favorites" }).click();
    await edit.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(favorite).toHaveAttribute("aria-pressed", "false");
});

test("rename, favorite, revisit and remove a catalog", async ({ desktop, catalog }) => {
    const { library } = desktop;
    const link = await addCatalog(library, catalog.url);
    const card = library.getByRole("listitem").filter({ has: link });
    const catalogs = library.getByRole("button", { name: "Catalogs", exact: true });
    await card.getByRole("button", { name: "Edit", exact: true }).click();
    const edit = library.getByRole("dialog", { name: "Edit OPDS feed" });
    await expect(edit.getByLabel("Name:")).toHaveValue("City library");
    await expect(edit.getByLabel("Link:")).toHaveValue(catalog.url);
    await expect(edit.getByRole("radio", { name: "Blue", exact: true })).toBeChecked();
    await edit.getByLabel("Name:").fill("Updated catalog");
    await edit.getByRole("button", { name: "Edit", exact: true }).click();
    const renamed = library.getByRole("link", { name: "Updated catalog" });
    const favorite = library.getByRole("button", { name: "Favorite catalog: Updated catalog" });
    await expect(favorite).toHaveAttribute("aria-pressed", "false");
    await favorite.click();
    await test.step.skip("TODO #4314 #4319: the renamed card reflects the favorite without reopening Catalogs", async () => {
        await expect(favorite).toHaveAttribute("aria-pressed", "true");
    });
    await renamed.click({ modifiers: ["Shift"] });
    const releases = library.getByRole("link", { name: "New releases" });
    await expect(releases).toBeVisible();
    await catalogs.click();
    await expect(favorite).toHaveAttribute("aria-pressed", "true");
    await library.getByRole("button", { name: "Resume browsing" }).click();
    await expect(releases).toBeVisible();
    await catalogs.click();
    const remove = library.getByRole("listitem").filter({ has: renamed }).getByRole("button", { name: "Delete", exact: true });
    await remove.click();
    const confirm = library.getByRole("alertdialog", { name: "Delete catalog?" });
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(renamed).toBeVisible();
    await remove.click();
    await confirm.getByRole("button", { name: "Yes" }).click();
    await expect(renamed).toHaveCount(0);
    await expect(library.getByRole("button", { name: "Resume browsing" })).toHaveCount(0);
});

test("inspect OPDS metadata, enlarge a cover and navigate by author and subject", async ({ desktop, catalog }) => {
    const { library } = desktop;
    await (await addCatalog(library, catalog.url)).click();
    const collection = library.getByRole("link", { name: "Maritime collection" });
    await collection.click();
    const card = library.getByRole("button", { name: /Moby-Dick in translation/ });
    await card.click();
    const details = library.getByRole("dialog");
    await expect(details).toContainText("Number of pages: 350");
    await expect(details).toContainText("Duration: 01:01:01");
    await details.getByRole("button", { name: "See more" }).click();
    const less = details.getByRole("button", { name: "See less" });
    await expect(less).toHaveAttribute("aria-expanded", "true");
    await less.click();
    await expect(details.getByText("Table of contents", { exact: true })).toBeVisible();
    await details.getByText("More information", { exact: true }).click();
    for (const text of ["Transcript(s) provided", "No hazards", "WCAG 2.2 Level AA", "Includes multilingual audio transcripts."]) {
        await expect(details.getByText(text).first()).toBeVisible();
    }
    const opened = await captureBrowserLinks(library);
    for (const href of certificationLinks) {
        await details.locator(`a[href="${href}"]`).click();
    }
    expect(await opened.jsonValue()).toEqual(certificationLinks);
    await opened.dispose();

    await details.getByRole("button", { name: "Enlarge cover image" }).click();
    const cover = library.getByRole("dialog", { name: "cover image" }).getByRole("img", { name: "cover image" });
    await expect(cover).toBeVisible();
    await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await library.keyboard.press("Escape");
    await details.getByText("Herman Melville", { exact: true }).press("Enter");
    await expect(library.getByRole("button", { name: /White Jacket/ })).toBeVisible();
    await library.locator("#opds_browserResults").getByRole("button", { name: "Previous", exact: true }).click();
    await expect(library.getByRole("button", { name: /Typee/ })).toBeVisible();
    await catalogMenu(library, "Home");
    await collection.click();
    await card.click();
    await details.getByText("Voyages", { exact: true }).press("Enter");
    await expect(library.getByRole("button", { name: /Sea log/ })).toBeVisible();
    expect(catalog.requests).toContain("GET /unavailable.png");
    expect(catalog.requests).toContain("GET /cover.png");
});

test("cancel a multi-file OPDS download, then retry and acquire the Web Publication", async ({ desktop, catalog }) => {
    const { library } = desktop;
    await (await addCatalog(library, catalog.url)).click();
    await library.getByRole("link", { name: "Web books" }).click();
    const card = library.getByRole("button", { name: /Two chapters/ });
    const dialog = library.getByRole("dialog");
    const acquire = dialog.getByRole("button", { name: /^Import/ });
    await card.click();
    await acquire.click();
    await expect(acquire).toBeDisabled();
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await close.click();
    await expect(dialog).toBeHidden();
    const panel = library.getByRole("region", { name: /Downloads/ });
    for (const chapter of ["first.xhtml", "second.xhtml"]) {
        await expect(panel.getByRole("progressbar", { name: chapter })).toBeVisible();
    }
    await expect.poll(() => catalog.requests).toEqual(expect.arrayContaining(["GET /first.xhtml", "GET /second.xhtml"]));
    await panel.getByRole("button", { name: /Cancel download/ }).click();
    await expect(panel).toBeHidden();
    await expect.poll(() => catalog.requests).toEqual(expect.arrayContaining(["ABORT /first.xhtml", "ABORT /second.xhtml"]));
    await card.click();
    await acquire.click();
    await expect(dialog.getByRole("button", { name: "Read", exact: true })).toBeVisible();
    await close.click();
    await expect(dialog).toBeHidden();
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    const publications = library.getByRole("main").locator("tbody tr");
    await expect(publications).toHaveCount(1);
    await expect(publications.getByRole("button", { name: /Menu.*Two chapters/ })).toBeVisible();
});
