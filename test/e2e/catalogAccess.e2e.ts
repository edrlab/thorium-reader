import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { json, text } from "node:stream/consumers";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { captureBrowserLinks, test as base } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

const atomType = "application/atom+xml;profile=opds-catalog;kind=acquisition";
const feedType = "application/opds+json";
const authType = "application/opds-authentication+json";
const publicationType = "application/opds-publication+json";
const extract = { rel: "preview", href: "/extract.epub", type: "application/epub+zip" };

const test = base.extend<{ service: { origin: string; requests: string[] } }>({
    service: async ({}, use, info) => {
        const requests: string[] = [];
        let origin: string;
        const server = createServer(async (request, response) => {
            const url = new URL(request.url, origin);
            const token = request.headers.authorization;
            requests.push(url.pathname + url.search);
            const send = (type: string, value: string | object, status = 200) => {
                response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" })
                    .end(typeof value === "string" ? value : JSON.stringify(value));
            };
            const catalog = () => send(feedType, {
                metadata: { title: "Member books" },
                links: [{ rel: "self", href: url.href, type: feedType }],
                navigation: [{ title: "Member shelf", href: "/shelf", type: feedType }],
            });
            switch (url.pathname) {
                case "/redirect":
                    response.writeHead(302, { Location: "http://127.0.0.1.invalid/" }).end();
                    return;
                case "/public":
                    return send(feedType, {
                        metadata: { title: "Public catalog" },
                        links: [
                            { rel: "self", href: url.href, type: feedType },
                            { rel: "http://opds-spec.org/auth/document", href: "/account-info", type: authType },
                        ],
                        navigation: [{ title: "Member books", href: "/members", type: feedType }],
                    });
                case "/account-info":
                    return send(authType, {
                        id: url.href, title: "Library account", authentication: [],
                        links: [{ rel: "http://opds-spec.org/shelf", href: "/members", type: feedType }],
                    });
                case "/members":
                    if (token === "Bearer first" || token === "Bearer renewed") return catalog();
                    return send(authType, {
                        id: url.href, title: "Library members",
                        links: [{ rel: "register", href: "/join" }, { rel: "help", href: "/help" }],
                        authentication: [{
                            type: "http://opds-spec.org/auth/oauth/password",
                            labels: { login: "Card number", password: "PIN" },
                            links: [{ rel: "authenticate", href: "/token" }, { rel: "refresh", href: "/refresh" }],
                        }],
                    }, 401);
                case "/token":
                case "/pnb-token": {
                    const form = new URLSearchParams(await text(request));
                    if (form.get("username") !== "loan-reader" || form.get("password") !== "local pin" || form.get("grant_type") !== "password" ||
                        (url.pathname === "/pnb-token" && (form.get("client_id") !== "12345" || form.get("client_secret") !== "local-only"))) {
                        return send("application/json", { error: "invalid_grant" }, 400);
                    }
                    return send("application/json", { access_token: "first", refresh_token: "test-refresh", token_type: "bearer" });
                }
                case "/shelf":
                    if (token !== "Bearer renewed") return send("application/json", {}, 401);
                    return send(feedType, {
                        metadata: { title: "Renewed session" },
                        links: [{ rel: "self", href: url.href, type: feedType }],
                        publications: [{ metadata: { title: "Renewed loan" }, links: [{ rel: "self", href: "/book" }] }],
                    });
                case "/refresh": {
                    const body = await json(request).catch(() => ({})) as { refresh_token?: string; grant_type?: string };
                    if (body?.refresh_token === "test-refresh" && body.grant_type === "refresh_token") {
                        return send("application/json", { access_token: "renewed" });
                    }
                    return send("application/json", { error: "invalid_grant" }, 400);
                }
                case "/external":
                    if (token === "Bearer local-callback") return catalog();
                    return send(authType, {
                        id: url.href, title: "Browser sign-in",
                        authentication: [{
                            type: "http://opds-spec.org/auth/oauth/implicit",
                            links: [{ rel: "authenticate", href: "/provider" }],
                        }],
                    }, 401);
                case "/provider": {
                    const callback = new URL("opds://authorize/");
                    callback.searchParams.set("state", url.searchParams.get("state"));
                    callback.searchParams.set("access_token", "local-callback");
                    return send("text/html", `<a href="${callback.href}">Approve test reader</a>`);
                }
                case "/featured":
                    return send(feedType, {
                        metadata: { title: "Featured books" },
                        links: [{ rel: "self", href: url.href, type: feedType }],
                        groups: [
                            { metadata: { title: "Fiction" }, publications: [{
                                metadata: { title: "Special edition", identifier: "id:one" },
                                links: [{ rel: "self", href: "/edition", type: publicationType }, extract],
                            }] },
                            { metadata: { title: "History" }, publications: [{
                                metadata: { title: "Other edition", identifier: "id:two" },
                                links: [{ ...extract, href: "/other.epub" }],
                            }] },
                        ],
                    });
                case "/edition":
                    return send(publicationType, {
                        metadata: { title: "Special edition", identifier: "id:one", author: "New author" },
                        links: [
                            extract,
                            { rel: "http://opds-spec.org/acquisition/buy", href: "/store", type: "text/html",
                                properties: { price: { currency: "EUR", value: 3.99 } } },
                            { rel: "http://opds-spec.org/acquisition/subscribe", href: "/subscribe", type: "text/html" },
                            { rel: "http://opds-spec.org/acquisition", href: "/manifest", type: "application/webpub+json" },
                            { rel: "http://opds-spec.org/acquisition", href: "/license", type: "application/vnd.readium.lcp.license.v1.0+json" },
                        ],
                    });
                case "/extract.epub":
                    response.writeHead(200, { "Content-Type": extract.type }).end(await readFile(info.outputPath("extract.epub")));
                    return;
                case "/books":
                case "/search":
                    return send(atomType, `<?xml version="1.0" encoding="utf-8"?>
                        <feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog">
                        <title>Classics</title><id>urn:catalog:classics</id><updated>2025-01-01T00:00:00Z</updated>
                        <link rel="search" href="/opensearch.xml" type="application/opensearchdescription+xml"/>
                        <link rel="http://opds-spec.org/facet" title="Short stories" href="/search?format=short"
                            type="${atomType}" opds:facetGroup="Format"/>
                        <entry>
                            <title>${url.searchParams.has("q") ? "Matched story" : url.searchParams.has("format") ? "Short story" : "Classic novel"}</title>
                            <id>urn:catalog:book</id><updated>2025-01-01T00:00:00Z</updated>
                            <author><name>Test author</name></author>
                            <link rel="http://opds-spec.org/acquisition/open-access" type="application/epub+zip" href="/book.epub"/>
                        </entry></feed>`);
                case "/opensearch.xml":
                    return send("application/opensearchdescription+xml", `<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
                        <ShortName>Classics</ShortName><Url type="application/atom+xml" template="/search?q={searchTerms}"/>
                    </OpenSearchDescription>`);
                case "/directory":
                    return send("application/json", { begin: url.searchParams.get("quickSearch") === "Lyon" ? [{
                        libraryGLN: "12345", libraryName: "Local PNB library", libraryTown: "Lyon",
                        libraryAddress: "1 rue du Test", libraryPostalCode: "69001",
                        libraryWebServiceOperator: "PROVIDER", libraryWebServiceURL: origin + "/library",
                    }] : [] });
                case "/library":
                    return send("application/json", {
                        authentication: { get_token: origin + "/pnb-token", refresh_token: origin + "/refresh" },
                        resources: [{ endpoint: origin + "/loans" }],
                    });
                case "/loans":
                    if (token !== "Bearer first") return send("application/json", {}, 401);
                    return send("application/json", { loans: [{
                        standardTitle: "French library loan", language: "fra", loanhLink: origin + "/loan.lcpl",
                        frontCoverMedium: origin + "/cover.jpg",
                    }] });
                case "/initialize":
                    return send("application/json", { tokenValue: "local-only" });
                case "/web":
                    return send("text/html", "<title>Web library</title>");
                default:
                    return send("text/plain", "Missing route", 404);
            }
        });
        server.listen(0, "127.0.0.1");
        try {
            await once(server, "listening");
            const address = server.address();
            if (!address || typeof address === "string") throw new Error("Missing test service address");
            origin = "http://127.0.0.1:" + address.port;
            await use({ origin, requests });
        } finally {
            server.close();
            server.closeAllConnections();
        }
    },
});

async function openFeed(library: Page, url: string, title: string) {
    await library.getByRole("button", { name: "Catalogs", exact: true }).click();
    await library.getByRole("button", { name: "Add OPDS feed" }).click();
    const dialog = library.getByRole("dialog");
    await dialog.getByLabel("Name:").fill(title);
    await dialog.getByLabel("Link:").fill(url);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await library.getByRole("link", { name: title, exact: true }).click();
}

test("OPDS feed dialog and login fields stay aligned as the window narrows", { tag: "@layout" }, async ({ desktop, service }) => {
    const { library } = desktop;
    await library.getByRole("button", { name: "Catalogs", exact: true }).click();
    await library.getByRole("button", { name: "Add OPDS feed" }).click();
    const dialog = library.getByRole("dialog");
    const name = dialog.getByLabel("Name:");
    const link = dialog.getByLabel("Link:");
    const palette = dialog.getByRole("radiogroup", { name: "Catalog color" });
    const help = dialog.getByRole("button", { name: "What Is OPDS?" });
    const add = dialog.getByRole("button", { name: "Add", exact: true });
    await name.fill("Local library");
    await link.fill(service.origin + "/members");
    for (const [width, height] of [[1220, 780], [760, 700]]) {
        await desktop.resize(library, width, height);
        await expect(async () => {
            const [modal, title, url, colors, toggle, cancel, submit] = await Promise.all([
                box(dialog), box(name), box(link), box(palette), box(help),
                box(dialog.getByRole("button", { name: "Cancel" })), box(add),
            ]);
            expectPx("Feed dialog center X", modal.centerX, width / 2);
            expectPx("Feed dialog center Y", modal.centerY, height / 2);
            expectPx("Feed dialog width", modal.width, Math.min(776, width - 60));
            expectPx("Collapsed dialog height", modal.height, 401);
            expectPx("Name inset after the leading icon", title.x - modal.x, 54);
            expectPx("Name below header", title.y - modal.y, 96.5);
            expectPx("Link left edge", url.x, title.x);
            expectPx("Link right edge", url.right, title.right);
            expectPx("Feed field spacing", url.y - title.y, 66);
            expectPx("Color picker left inset", colors.x - modal.x, 21);
            expectPx("Help left edge", toggle.x, colors.x);
            expectPx("Gap below color picker", toggle.y - colors.bottom, 10);
            expectPx("Footer button centers", submit.centerY, cancel.centerY);
            expectPx("Footer button gap", submit.x - cancel.right, 10);
            expectPx("Add right inset", modal.right - submit.right, 41);
            expectPx("Add bottom inset", modal.bottom - submit.bottom, 21);
        }).toPass({ timeout: 10_000 });
    }

    const radio = palette.getByRole("radio", { name: "Blue" });
    await radio.press("Space");
    await expect(radio).toBeChecked();
    const blue = palette.locator('label[data-color="blue"]');
    const colors = await box(palette);
    // Three 27px swatches and their 1px gaps precede Blue.
    const swatch = await box(blue);
    expectBox("Blue swatch", swatch, { x: colors.x + 3 + 3 * 28, y: colors.y + 3, width: 27, height: 27 });
    const check = await box(blue.locator("svg"));
    expectPx("Color check center X", check.centerX, swatch.centerX);
    expectPx("Color check center Y", check.centerY, swatch.centerY);

    await desktop.resize(library, 760, 600);
    await help.click();
    const docs = dialog.getByRole("link", { name: "OPDS official website" });
    await expect(docs).toBeVisible();
    await expect(async () => {
        const [modal, submit] = await Promise.all([box(dialog), box(add)]);
        expectPx("Expanded dialog top inset", modal.y, 30);
        expectPx("Expanded dialog bottom inset", 600 - modal.bottom, 30);
        expect(modal.bottom - submit.bottom, "Sticky Add button before scrolling").toBeGreaterThanOrEqual(10);
        expect(modal.bottom - submit.bottom, "Sticky Add button before scrolling").toBeLessThanOrEqual(22);
    }).toPass({ timeout: 10_000 });
    const scrolled = await dialog.locator("form").evaluate(el => {
        el.scrollTop = el.scrollHeight;
        return el.scrollTop;
    });
    expect(scrolled, "Expanded help must overflow the compact dialog").toBeGreaterThan(0);
    await expect(async () => {
        const [modal, website, submit] = await Promise.all([box(dialog), box(docs), box(add)]);
        expectPx("Documentation left inset", website.x - modal.x, 21);
        expectPx("Space between help link and Add", submit.y - website.bottom, 41);
        expectPx("Add bottom inset after scrolling", modal.bottom - submit.bottom, 21);
    }).toPass({ timeout: 10_000 });
    await add.click();
    await library.getByRole("link", { name: "Local library", exact: true }).click();
    const results = library.locator("#opds_browserResults");
    const form = results.locator("form");
    const card = form.getByLabel("Card number");
    const pin = form.getByLabel("PIN", { exact: true });
    const login = form.getByRole("button", { name: "Login", exact: true });
    await expect(card).toBeVisible();
    for (const [width, height] of [[760, 700], [1220, 780]]) {
        await desktop.resize(library, width, height);
        await expect(async () => {
            const [panel, user, password, submit] = await Promise.all([box(form), box(card), box(pin), box(login)]);
            // The results pane reserves a 25px end gutter in addition to the native scrollbar.
            const pane = await results.evaluate(el => {
                const rect = el.getBoundingClientRect();
                return { center: rect.left + (el.clientWidth - 25) / 2, inlineSize: rect.width - 25 };
            });
            const inset = 1 + Math.min(40, Math.max(24, pane.inlineSize * 0.05));
            expectPx("Login panel width", panel.width, 440);
            expectPx("Login panel center", panel.centerX, pane.center);
            for (const [label, field] of [["Card number", user], ["PIN", password], ["Login", submit]] as const) {
                expectPx(`${label} left inset`, field.x - panel.x, inset);
                expectPx(`${label} right inset`, panel.right - field.right, inset);
                expectPx(`${label} height`, field.height, 44);
            }
            expect(password.y).toBeGreaterThan(user.bottom);
            expectPx("Gap before Login", submit.y - password.bottom, 24);
        }).toPass({ timeout: 10_000 });
    }
    await card.fill("loan-reader");
    await pin.fill("local pin");
    await login.click();
    await expect(library.getByRole("link", { name: "Member shelf" })).toBeVisible();
});

test("the launcher blocks external requests and redirects from a local catalog", async ({ desktop, service }) => {
    const errors = await desktop.app.evaluate(async ({ session }, origin) => {
        const http = process.getBuiltinModule("node:http");
        const https = process.getBuiltinModule("node:https");
        const lookup = () => { throw new Error("Unexpected DNS lookup"); };
        const results = await Promise.allSettled([
            Promise.resolve().then(() => http.request(new URL("http://crl.edrlab.telesec.de/"), { lookup })),
            Promise.resolve().then(() => https.get({ hostname: "raw.githubusercontent.com", lookup })),
            fetch(origin + "/redirect"),
            session.defaultSession.fetch(origin + "/redirect"),
            session.fromPartition("catalog-test").fetch(origin + "/redirect"),
        ]);
        return results.map(result => result.status === "rejected" && String(result.reason.cause ?? result.reason));
    }, service.origin);
    expect(errors).toEqual([
        expect.stringContaining("E2E blocked external host crl.edrlab.telesec.de"),
        expect.stringContaining("E2E blocked external host raw.githubusercontent.com"),
        expect.stringContaining("E2E blocked external host 127.0.0.1.invalid"),
        expect.stringContaining("ERR_BLOCKED_BY_CLIENT"),
        expect.stringContaining("ERR_BLOCKED_BY_CLIENT"),
    ]);
    expect(service.requests).toEqual(["/redirect", "/redirect", "/redirect"]);
});

test("saved catalog actions stay aligned while toggling favorites and resizing", { tag: "@layout" }, async ({ desktop, service }) => {
    const { library } = desktop;
    await openFeed(library, service.origin + "/public", "City catalog");
    await expect(library.getByRole("link", { name: "Member books" })).toBeVisible();
    await library.getByRole("button", { name: "Catalogs", exact: true }).click();
    const link = library.getByRole("link", { name: "City catalog", exact: true });
    const card = library.getByRole("listitem").filter({ has: link });
    const favorite = card.getByRole("button", { name: "Favorite catalog: City catalog" });
    const shelf = card.getByRole("button", { name: "Shelf", exact: true });
    await expect(shelf).toBeVisible();
    for (const [width, height, pressed] of [[1220, 780, "true"], [760, 700, "false"]] as const) {
        await desktop.resize(library, width, height);
        await favorite.click();
        await test.step(`Favorite state at ${width}px`, async step => {
            step.skip(pressed === "false", "TODO #4314 #4319: removing the favorite refreshes the resized card");
            await expect(favorite).toHaveAttribute("aria-pressed", pressed);
        });
        await expect(async () => {
            const [main, tile, icon, star, books, edit, remove] = await Promise.all([
                box(library.getByRole("main")), box(card), box(link.locator("svg")), box(favorite), box(shelf),
                box(card.getByRole("button", { name: "Edit", exact: true })),
                box(card.getByRole("button", { name: "Delete", exact: true })),
            ]);
            expectPx("Catalog left inset", tile.x - main.x, 30);
            expectPx("Catalog width", tile.width, 260);
            expectPx("Catalog height", tile.height, 175);
            expectBox("Catalog icon", icon, { x: tile.x + 20, y: tile.y + 25, width: 52, height: 52 });
            expectBox("Favorite", star, { x: tile.right - 40, y: tile.y + 10, width: 30, height: 30 });
            expectBox("Shelf", books, { x: tile.right - 107, y: tile.bottom - 40, width: 30, height: 30 });
            expectBox("Edit", edit, { x: books.right + 2, y: books.y, width: 30, height: 30 });
            expectBox("Delete", remove, { x: edit.right + 2, y: edit.bottom - 28, width: 28, height: 28 });
        }).toPass({ timeout: 10_000 });
    }
    await shelf.click();
    await expect(library.getByLabel("Card number")).toBeVisible();
});

test("a rejected OPDS login pushes the form down and keeps the help links aligned", { tag: "@layout" }, async ({ desktop, service }) => {
    const { library } = desktop;
    await desktop.resize(library, 1220, 780);
    await openFeed(library, service.origin + "/members", "Local library");
    const form = library.locator("#opds_browserResults form");
    const title = form.getByRole("heading", { name: "Login" });
    const username = form.getByLabel("Card number");
    const pin = form.getByLabel("PIN", { exact: true });
    const error = form.getByRole("alert");
    await username.fill("loan-reader");
    await pin.fill("wrong pin");
    const initial = await box(form);
    const heading = await box(title);
    await pin.press("Enter");
    await expect(error).toContainText("Unable to sign in");
    await expect(async () => {
        const [expanded, warning] = await Promise.all([box(form), box(error)]);
        expectPx("Warning replaces the title at the top", warning.y - expanded.y, heading.y - initial.y);
        expectPx("Increase in login height", expanded.height - initial.height, warning.height + 24);
    }).toPass({ timeout: 10_000 });
    for (const [width, height] of [[1220, 780], [760, 700]]) {
        await desktop.resize(library, width, height);
        await expect(async () => {
            const [panel, alert, login, field, submit, register, help] = await Promise.all([
                box(form), box(error), box(title), box(username), box(form.getByRole("button", { name: "Login" })),
                box(form.getByRole("button", { name: "Register" })), box(form.getByRole("button", { name: service.origin + "/help" })),
            ]);
            expectPx("Warning left edge", alert.x, field.x);
            expectPx("Warning right edge", alert.right, field.right);
            expectPx("Title below warning", login.y - alert.bottom, 24);
            expectPx("Login title center", login.centerX, panel.centerX);
            expectPx("Registration below divider", register.y - submit.bottom, 24 + 1 + 24);
            expectPx("Register center", register.centerX, panel.centerX);
            expectPx("Help center", help.centerX, panel.centerX);
            expectPx("Help link spacing", help.y - register.bottom, 12);
            expectPx("Bottom padding matches left padding", panel.bottom - help.bottom, field.x - panel.x);
        }).toPass({ timeout: 10_000 });
    }
    await username.fill("loan-reader");
    await pin.fill("local pin");
    await pin.press("Enter");
    await expect(library.getByRole("link", { name: "Member shelf" })).toBeVisible();
});

test("the saved catalog shelf discovers its login URL without fetching personal books in advance", async ({ desktop, service }) => {
    const { library } = desktop;
    await openFeed(library, service.origin + "/public", "City catalog");
    await expect(library.getByRole("link", { name: "Member books", exact: true })).toBeVisible();
    await library.getByRole("button", { name: "Catalogs", exact: true }).click();
    const card = library.getByRole("listitem").filter({ has: library.getByRole("link", { name: "City catalog" }) });
    const shelf = card.getByRole("button", { name: "Shelf", exact: true });
    await expect(shelf).toBeVisible();
    expect(service.requests).not.toContain("/members");
    await shelf.press("Enter");
    await expect(library.getByLabel("Card number")).toBeVisible();
    expect(service.requests).toContain("/account-info");
    expect(service.requests).toContain("/members");
    expect(service.requests).not.toContain("/shelf");
});

test("catalog sign-up and help resolve relative links, and logout clears a renewed session", async ({ desktop, service }) => {
    const { library } = desktop;
    const opened = await captureBrowserLinks(library);
    await openFeed(library, service.origin + "/members", "Local library");
    await library.getByRole("button", { name: "Register", exact: true }).click();
    await library.getByRole("button", { name: service.origin + "/help" }).click();
    expect(await opened.jsonValue()).toEqual([service.origin + "/join", service.origin + "/help"]);
    const card = library.getByLabel("Card number");
    const pin = library.getByLabel("PIN", { exact: true });
    await card.fill("loan-reader");
    await pin.fill("local pin");
    await pin.press("Enter");
    await library.getByRole("link", { name: "Member shelf" }).click();
    await expect(library.getByRole("button", { name: /Renewed loan/ })).toBeVisible();
    expect(service.requests.filter(path => path === "/refresh")).toHaveLength(1);
    await library.getByRole("button", { name: "Catalog options" }).click();
    await library.getByRole("menuitem", { name: "Logout" }).click();
    await expect(card).toHaveValue("");
    await expect(pin).toHaveValue("");
    await expect(library.getByRole("button", { name: /Renewed loan/ })).toHaveCount(0);
    await opened.dispose();
});

test("a failed external sign-in can be retried in the in-app browser", async ({ desktop, service }) => {
    const { library, app } = desktop;
    await app.evaluate(({ shell }) => {
        shell.openExternal = async () => { throw new Error("No default browser"); };
    });
    const opened = await captureBrowserLinks(library);
    await openFeed(library, service.origin + "/external", "Browser login");
    await expect(library.getByRole("status").filter({ hasText: "Unable to sign in" })).toBeVisible();
    await library.getByRole("button", { name: "Open external browser" }).click();
    const manual = new URL((await opened.jsonValue())[0]);
    expect(manual.origin + manual.pathname).toBe(service.origin + "/provider");
    expect(manual.searchParams.get("redirect_uri")).toBe("opds://authorize/");
    expect(manual.searchParams.get("state")).toBeTruthy();
    const [fallback] = await Promise.all([
        app.waitForEvent("window", { timeout: 15_000 }),
        library.getByRole("button", { name: "Alternative login" }).click(),
    ]);
    const approve = fallback.getByRole("link", { name: "Approve test reader" });
    await expect(approve).toBeVisible();
    expect(new URL(fallback.url()).searchParams.get("state")).not.toBe(manual.searchParams.get("state"));
    await approve.click();
    await expect.poll(() => fallback.isClosed()).toBe(true);
    await expect(library.getByRole("link", { name: "Member shelf" })).toBeVisible();
    await opened.dispose();
});

test("OPDS 1 Atom facets and relative OpenSearch templates work at compact width", async ({ desktop, service }) => {
    const { library } = desktop;
    await desktop.resize(library, 760, 700);
    await openFeed(library, service.origin + "/books", "Classic books");
    await expect(library.getByRole("button", { name: /Classic novel/ })).toBeVisible();
    await library.getByRole("link", { name: "Short stories" }).click();
    await expect(library.getByRole("button", { name: /Short story/ })).toBeVisible();
    const toggle = library.getByRole("button", { name: "Search", exact: true });
    await toggle.click();
    const field = library.getByRole("searchbox", { name: "Search" });
    await expect(field).toBeFocused();
    await field.press("Escape");
    await expect(toggle).toBeFocused();
    await toggle.click();
    const term = "café & tea";
    await field.fill(term);
    await field.press("Enter");
    await expect(library.getByRole("button", { name: /Matched story/ })).toBeVisible();
    await expect(field).toHaveValue(term);
    expect(service.requests.some(path => new URL(path, service.origin).searchParams.get("q") === term)).toBe(true);
});

test("About and HTML feeds open once in the system browser and leave the library usable", async ({ desktop, service }) => {
    const opened = await captureBrowserLinks(desktop.library);
    await desktop.library.getByRole("link", { name: /^About Thorium.*online/ }).press("Enter");
    await expect.poll(() => opened.jsonValue()).toEqual(["https://www.thoriumreader.com/"]);
    await openFeed(desktop.library, service.origin + "/web", "Web reading room");
    await expect(desktop.library.getByRole("button", { name: "Add OPDS feed" })).toBeVisible();
    expect(await opened.jsonValue()).toEqual(["https://www.thoriumreader.com/", service.origin + "/web"]);
    await opened.dispose();
});

async function routePnbRegistry(app: ElectronApplication, serviceOrigin: string) {
    // Rewrite the two fixed PNB endpoints before the launcher's loopback check.
    await app.evaluate((_, origin) => {
        const https = process.getBuiltinModule("node:https");
        const http = process.getBuiltinModule("node:http");
        https.request = new Proxy(https.request, {
            apply(target, receiver, args) {
                if (typeof args[0] !== "string" && !(args[0] instanceof URL)) return Reflect.apply(target, receiver, args);
                const url = new URL(args[0]);
                if (url.hostname !== "pnb-app.centprod.com") return Reflect.apply(target, receiver, args);
                if (url.pathname.endsWith("/librarySearch")) return http.request(origin + "/directory" + url.search);
                if (url.pathname.endsWith("/getInitialisationToken")) return http.request(origin + "/initialize" + url.search);
                throw new Error("Unrecognized PNB registry route");
            },
        });
    }, serviceOrigin);
}

test("PNB directory search handles no matches and the saved account opens its loans after restart", async ({ desktop, service }) => {
    const { library } = desktop;
    await routePnbRegistry(desktop.app, service.origin);
    const opened = await captureBrowserLinks(library);
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Advanced" }).click();
    const pnb = dialog.getByRole("checkbox", { name: /Activate the 'PNB'/ });
    if (!await pnb.isChecked()) await pnb.press("Space");
    await expect(pnb).toBeChecked();
    await library.keyboard.press("Escape");
    await library.getByRole("button", { name: "Catalogs", exact: true }).click();
    await library.getByRole("button", { name: "Add library account" }).click();
    await dialog.getByRole("button", { name: "How does it work?" }).click();
    await dialog.getByRole("link", { name: "Thorium Documentation" }).click();
    expect(await opened.jsonValue()).toEqual(["https://support.thoriumreader.com/"]);
    await opened.dispose();
    const search = dialog.getByRole("searchbox", { name: "Search" });
    await search.fill("Nowhere");
    await dialog.getByRole("button", { name: "Search", exact: true }).click();
    await expect(dialog.getByText("No library found (Nowhere)")).toBeVisible();
    await expect.poll(() => service.requests).toContainEqual(expect.stringMatching(/^\/directory\?.*quickSearch=Nowhere$/));
    await search.fill("Lyon");
    await search.press("Enter");
    const result = dialog.getByRole("button", { name: /Local PNB library/ });
    await result.click();
    await expect(result).toHaveAttribute("aria-pressed", "true");
    const add = dialog.getByRole("button", { name: "Add", exact: true });
    await expect(add).toBeFocused();
    await library.keyboard.press("Enter");
    // Electron prevents native form navigation. Check the rendered result without awaiting that navigation.
    await expect.poll(() => library.getByRole("link", { name: "Local PNB library" }).isVisible()).toBe(true);
    await desktop.restart();
    await routePnbRegistry(desktop.app, service.origin);
    await desktop.library.getByRole("button", { name: "Catalogs", exact: true }).click();
    await desktop.library.getByRole("link", { name: "Local PNB library" }).click();
    await desktop.library.getByRole("textbox", { name: "Login" }).fill("loan-reader");
    await desktop.library.getByLabel("Password", { exact: true }).fill("local pin");
    await desktop.library.getByRole("button", { name: "Login", exact: true }).click();
    await expect(desktop.library.getByRole("button", { name: /French library loan/ })).toBeVisible();
    expect(service.requests).toContain("/initialize?library=12345");
});

test("grouped OPDS entries show full offers and mark only the imported extract as downloaded", async ({ desktop, service }, info) => {
    const { library } = desktop;
    await writeSelectionPublication(info.outputPath("extract.epub"), "spread");
    const opened = await captureBrowserLinks(library);
    await openFeed(library, service.origin + "/featured", "Staff picks");
    const fiction = library.locator("section").filter({ has: library.getByRole("heading", { name: "Fiction" }) });
    const card = fiction.getByRole("button", { name: /Special edition/ });
    const dialog = library.getByRole("dialog");
    await card.click();
    await expect(dialog.getByRole("button", { name: /Import .*webpub/i })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: /Import .*LCP/ })).toBeEnabled();
    await expect(dialog).toContainText("3.99");
    await dialog.getByRole("button", { name: "Buy publication" }).click();
    await card.click();
    await dialog.getByRole("button", { name: "Subscribe" }).click();
    expect(await opened.jsonValue()).toEqual([service.origin + "/store", service.origin + "/subscribe"]);
    await card.click();
    await expect(dialog.getByRole("button", { name: "Subscribe" })).toBeVisible();
    await dialog.getByRole("button", { name: /Import extract.*EPUB/ }).click();
    await expect(dialog.getByRole("button", { name: "Read", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(fiction.getByText("Downloaded", { exact: true })).toBeVisible();
    await expect(library.getByText("Downloaded", { exact: true })).toHaveCount(1);
    expect(service.requests).not.toContain("/other.epub");
    await opened.dispose();
});
