import { expect, type Locator } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "./fixtures";

const books = path.resolve(__dirname, "../profile/thorium_university_press/publications");

test("Welcome screen", async ({ profile }) => {
    const welcome = (version: number) => profile.pack(version, {
        links: [{ rel: "welcome-screen", href: "welcome.html", type: "text/html", language: "en" }],
        files: {
            "welcome.html": `<section>
                <style>
                    h1, button, [role="checkbox"] { --publisher-edition: ${version}; }
                    section::before { content: ""; position: fixed; inset: 0; z-index: 9999; }
                </style>
                <h1>Welcome to edition ${version}</h1>
                <a href="https://example.test/">Learn more</a>
            </section>`,
        },
    });
    const second = welcome(2);
    const download = profile.holdDownload();
    await profile.start(welcome(1));
    await profile.activate();
    const dialog = profile.page.getByRole("alertdialog");
    const expectWelcome = async (version: number) => {
        const heading = dialog.getByRole("heading", { name: `Welcome to edition ${version}` });
        await expect(heading).toHaveCSS("--publisher-edition", String(version));
        await expect(dialog.getByRole("button", { name: "Yes", exact: true })).toHaveCSS("--publisher-edition", "");
        await expect(dialog.locator("[role=checkbox]")).toHaveCSS("--publisher-edition", "");
    };
    await expectWelcome(1);
    await dialog.locator("[role=checkbox]").press("Shift+Tab");
    await expect(dialog.getByRole("link", { name: "Learn more" })).toBeFocused();
    (await download).end(second);
    await expectWelcome(2);
    await expect(dialog).not.toContainText("Welcome to edition 1");
    await profile.dismissWelcome();
    const third = welcome(3);
    const next = profile.holdDownload();
    await profile.check.click();
    await expect(profile.status).toContainText("Checking for updates");
    (await next).end(third);
    await expect(profile.status).toContainText("Profile updated");
    await expect(profile.page.getByText("Edition 3", { exact: true })).toBeVisible();
    await profile.assertInstalled(third);
    await expect(dialog).toHaveCount(0);
});

test("Profile pages load local images and block remote assets", async ({ profile }) => {
    const invalid = [
        { title: "Empty keyframes", href: "animation.html", css: "@keyframes publisher {}" },
        { title: "Nested selector", href: "nested.html", css: ".custom-profile-screen { & h1 { color: red; } }" },
    ];
    const page = (welcome: boolean) => {
        const remote = profile.origin + (welcome ? "/welcome" : "/screen");
        const heading = welcome ? "h1" : ".custom-profile-screen h1";
        return `<article>
            <style>
                @\\69mport "${remote}/theme.css";
                ${heading} { --publisher-color: teal; }
            </style>
            <style>${heading} { background-image: url("${remote}/heading.png"); }</style>
            ${welcome ? invalid.map(({ css }) => `<style>${css} h1 { --invalid-sheet: yes; }</style>`).join("") : ""}
            <h1>Publisher page</h1>
            <p style="background-image: image-set('${remote}/inline.png' 1x)">Illustrations</p>
            <p style="background: var(--color-neutral-base) url('${remote}/background.png')">Background</p>
            <img src="${remote}/cover.png" alt="Remote">
            <img srcset="${remote}/small.png 1x, ${remote}/large.png 2x" alt="Remote choices">
            <img src="local.svg" alt="Packaged">
            <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Embedded">
            <form><label for="wizardCheckbox">Label</label><button form="host" formaction="${remote}/send">Send</button></form>
            <a href="https://example.test/" autofocus>Publisher website</a>
        </article>`;
    };
    await profile.start(profile.pack(1, {
        self: false,
        images: [{ rel: "image", href: "local.svg" }],
        links: [
            { rel: "welcome-screen", href: "welcome.html" },
            { rel: "screen", title: "Publisher info", href: "info.html" },
            ...invalid.map(({ title, href }) => ({ rel: "screen", title, href })),
        ],
        files: {
            "welcome.html": page(true),
            "info.html": page(false),
            "local.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="17" height="10"/>',
            ...Object.fromEntries(invalid.map(({ href, css }) => [href, `<style>${css}</style><h1>Rejected page</h1>`])),
        },
    }));
    const expectPage = async (root: Locator) => {
        const content = root.locator("article");
        const heading = content.getByRole("heading", { name: "Publisher page" });
        await expect(heading).toHaveCSS("--publisher-color", "teal");
        await expect(heading).toHaveCSS("--invalid-sheet", "");
        await expect(heading).toHaveCSS("background-image", "none");
        expect((await root.locator("style").allTextContents()).join("")).not.toContain("theme.css");
        await expect(content.getByText("Illustrations")).toHaveCSS("background-image", "none");
        await expect(content.getByText("Background")).toHaveCSS("background-image", "none");
        await expect(content.locator("form, [form], [formaction], [for], [autofocus]")).toHaveCount(0);
        await expect(content.locator(`img[src*="${profile.origin}"], img[srcset*="${profile.origin}"]`)).toHaveCount(0);
        await expect(content.getByAltText("Packaged")).toHaveJSProperty("naturalWidth", 17);
        await expect(content.getByAltText("Embedded")).toHaveJSProperty("naturalWidth", 1);
        const link = content.getByRole("link", { name: "Publisher website" });
        await expect(link).toHaveAttribute("href", "https://example.test/");
        await link.click({ trial: true });
        expect(profile.requests).toHaveLength(0);
    };
    await profile.activate();
    await expectPage(profile.page.getByRole("alertdialog"));
    await profile.dismissWelcome();
    await profile.closeSettings();
    const screen = profile.page.locator(".custom-profile-screen");
    await profile.page.getByRole("button", { name: "Publisher info" }).click();
    await expectPage(screen);
    for (const { title } of invalid) {
        const link = profile.page.getByRole("button", { name: title });
        await link.click();
        await expect(link).toHaveAttribute("aria-pressed", "true");
        await expect(screen.getByRole("alert")).toBeVisible();
    }
});

for (const removed of [false, true]) {
    test(removed ? "Screen removal" : "Screen refresh", async ({ profile }) => {
        const screen = (version: number) => profile.pack(version, {
            links: [{ rel: "screen", title: "Test page", href: "page.html", type: "text/html", language: "en" }],
            files: {
                "page.html": `<html><head><style>
                    @media (min-width: 1px) { .custom-profile-screen h1 { --publisher-edition: ${version}; } }
                </style></head><body><main><h1>News from edition ${version}</h1></main></body></html>`,
            },
        });
        const second = removed ? profile.pack(2) : screen(2);
        const download = profile.holdDownload();
        await profile.start(screen(1));
        await profile.activate();
        await profile.dismissWelcome();
        await profile.closeSettings();
        const link = profile.page.getByRole("button", { name: "Test page" });
        await link.click();
        await expect(profile.page.getByText("News from edition 1")).toBeVisible();
        await expect(profile.page.getByText("News from edition 1")).toHaveCSS("--publisher-edition", "1");
        (await download).end(second);
        if (removed) {
            await expect(link).toHaveCount(0);
            await expect(profile.page.getByRole("button", { name: "Home", exact: true })).toHaveAttribute("aria-pressed", "true");
        } else {
            await expect(profile.page.getByText("News from edition 2")).toBeVisible();
            await expect(profile.page.getByText("News from edition 2")).toHaveCSS("--publisher-edition", "2");
            await expect(link).toHaveAttribute("aria-pressed", "true");
        }
        await expect(profile.page.getByText("News from edition 1")).toHaveCount(0);
        await profile.assertInstalled(second);
    });
}

test("Logo revision", async ({ profile }) => {
    const logo = (version: number) => profile.pack(version, {
        images: [{ rel: "logo", href: "logo.svg" }],
        files: {
            "logo.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="${version * 50}" height="50"><circle r="20"/></svg>`,
        },
    });
    const second = logo(2);
    const download = profile.holdDownload();
    await profile.start(logo(1));
    await profile.activate();
    await profile.dismissWelcome();
    await profile.closeSettings();
    const image = profile.page.locator("nav img");
    await expect(image).toHaveJSProperty("naturalWidth", 50);
    const old = await image.getAttribute("src");
    (await download).end(second);
    await expect(image).toHaveJSProperty("naturalWidth", 100);
    const current = await image.getAttribute("src");
    expect(current).not.toBe(old);
    expect(new URL(current).pathname.split("/").pop()).toBe(new URL(old).pathname.split("/").pop());
    const available = (url: string) => profile.page.evaluate(async (src) =>
        fetch(src, { cache: "no-store" }).then((response) => response.ok, () => false), url);
    expect(await available(current)).toBe(true);
    expect(await available(old)).toBe(false);
});

test("Logo selection follows the display area", async ({ profile }) => {
    const svg = (width: number, height: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}"/></svg>`;
    profile.holdDownload();
    await profile.start(profile.pack(1, {
        images: [
            { rel: "logo", href: "square.svg", type: "image/svg+xml", width: 50, height: 50 },
            { rel: "logo", href: "wide.svg", type: "image/svg+xml", width: 180, height: 60 },
        ],
        files: { "square.svg": svg(50, 50), "wide.svg": svg(180, 60) },
    }));
    await profile.activate();
    await profile.dismissWelcome();
    await profile.closeSettings();
    const resize = (width: number) => profile.app.evaluate(({ BrowserWindow }, w) => {
        const library = BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().includes("index_library.html"));
        library.setMinimumSize(400, 400);
        library.setContentSize(w, 700);
    }, width);
    const image = profile.page.locator("nav img");
    await resize(1100);
    await expect(image).toHaveJSProperty("naturalWidth", 180);
    await resize(700);
    await expect(image).toHaveJSProperty("naturalWidth", 50);
    await resize(1100);
    await expect(image).toHaveJSProperty("naturalWidth", 180);
});

test("Reader theme", async ({ profile }) => {
    const second = profile.pack(2, { primary: "#CC8833" });
    const download = profile.holdDownload();
    fs.writeFileSync(profile.installed, profile.pack(1, { primary: "#2233AA" }));
    await profile.launch(path.join(books, "moby.epub"));
    const reader = await profile.window("reader");
    await expect(reader).toHaveTitle(/Moby.Dick/i);
    const book = reader.locator("webview").first();
    await expect(book).toBeAttached();
    await profile.settings();
    await profile.activate();
    await profile.dismissWelcome();
    for (const page of [profile.page, reader]) {
        await expect(page.locator("html")).toHaveCSS("--theme-primary_light", "#2233AA");
    }
    // History updates also emit navigation events. Retain the actual EPUB view to detect replacement.
    const originalView = await book.elementHandle();
    (await download).end(second);
    await expect(profile.status).toContainText("Profile updated");
    for (const page of [profile.page, reader]) {
        await expect(page.locator("html")).toHaveCSS("--theme-primary_light", "#CC8833");
        await expect(page.locator("html")).toHaveCSS("--theme-primary_dark", "#CC8833");
    }
    await expect(reader).toHaveTitle(/Moby.Dick/i);
    expect(await originalView.evaluate((element) => element.isConnected)).toBe(true);
    await profile.assertInstalled(second);
});

for (const replaced of [false, true]) {
    test(replaced ? "Replaced bundled publication" : "Bundled publication", async ({ profile }) => {
        const book = (version: number, file: string) => profile.pack(version, {
            publications: [{
                metadata: {
                    "@type": "http://schema.org/Book", title: `Book edition ${version}`, identifier: "urn:e2e:book",
                    language: "en", author: { name: "Test publisher" },
                },
                links: [{ rel: "http://opds-spec.org/acquisition/open-access", href: "book.epub", type: "application/epub+zip" }],
                images: [{ href: "cover.png", type: "image/png", height: 400, width: 260 }],
            }],
            files: {
                "book.epub": fs.readFileSync(path.join(books, file + ".epub")),
                "cover.png": fs.readFileSync(path.join(books, file + ".png")),
            },
        });
        const second = book(2, replaced ? "jaune" : "moby");
        const download = profile.holdDownload();
        await profile.start(book(1, "moby"));
        await profile.activate();
        await profile.dismissWelcome();
        await profile.closeSettings();
        await profile.page.getByRole("button", { name: /Book edition 1/ }).click();
        const dialog = profile.page.getByRole("dialog");
        const read = dialog.getByRole("button", { name: "Read", exact: true });
        await expect(dialog).toContainText("Book edition 1");
        await dialog.getByRole("button", { name: /Import.*EPUB/ }).click();
        await expect(read).toBeVisible();
        (await download).end(second);
        await expect(dialog).toContainText("Book edition 2");
        await expect(dialog).not.toContainText("Book edition 1");
        if (replaced) {
            await expect(read).toHaveCount(0);
            await expect(dialog.getByRole("button", { name: /Import.*EPUB/ })).toBeEnabled();
        } else {
            await expect(read).toBeVisible();
        }
        await profile.assertInstalled(second);
    });
}
