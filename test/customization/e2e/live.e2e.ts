import { expect } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "./fixtures";

const books = path.resolve(__dirname, "../profile/thorium_university_press/publications");

test("Welcome screen", async ({ profile }) => {
    const welcome = (version: number) => profile.pack(version, {
        links: [{ rel: "welcome-screen", href: "welcome.html", type: "text/html", language: "en" }],
        files: { "welcome.html": `<h1>Welcome to edition ${version}</h1>` },
    });
    const second = welcome(2);
    const download = profile.holdDownload();
    await profile.start(welcome(1));
    await profile.activate();
    const dialog = profile.page.getByRole("alertdialog");
    await expect(dialog).toContainText("Welcome to edition 1");
    (await download).end(second);
    await expect(dialog).toContainText("Welcome to edition 2");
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

for (const removed of [false, true]) {
    test(removed ? "Screen removal" : "Screen refresh", async ({ profile }) => {
        const screen = (version: number) => profile.pack(version, {
            links: [{ rel: "screen", title: "Test page", href: "page.html", type: "text/html", language: "en" }],
            files: { "page.html": `<h1>News from edition ${version}</h1>` },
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
        (await download).end(second);
        if (removed) {
            await expect(link).toHaveCount(0);
            await expect(profile.page.getByRole("button", { name: "Home", exact: true })).toHaveAttribute("aria-pressed", "true");
        } else {
            await expect(profile.page.getByText("News from edition 2")).toBeVisible();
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
