import { expect, type Locator } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { test as base } from "./fixtures";

const test = base.extend<{ optionalLists: boolean }>({ optionalLists: [true, { option: true }] });
test.use({
    publicationPath: async ({ optionalLists }, use, info) => {
        const path = info.outputPath("navigation.epub");
        const book = new ZipFile();
        book.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
        book.addBuffer(Buffer.from(`<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
            <rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles>
        </container>`), "META-INF/container.xml");
        book.addBuffer(Buffer.from(`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:identifier id="id">nav-example</dc:identifier><dc:title>Navigation sample</dc:title>
                <dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
            </metadata>
            <manifest>
                <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
                <item id="text" href="chapter.xhtml" media-type="application/xhtml+xml"/>
            </manifest>
            <spine><itemref idref="text"/></spine>
        </package>`), "package.opf");
        book.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
            <head><title>Contents</title></head><body>
                <nav epub:type="toc"><ol><li><a href="chapter.xhtml">Chapter</a></li>
                    <li><span>Part One</span><ol><li><a href="chapter.xhtml#detail">Details</a></li></ol></li></ol></nav>
                ${optionalLists ? `<nav epub:type="landmarks"><ol><li><a epub:type="bodymatter" href="chapter.xhtml">Start</a></li></ol></nav>
                <nav epub:type="page-list"><ol><li><a href="chapter.xhtml#page">1</a></li></ol></nav>` : ""}
            </body></html>`), "nav.xhtml");
        book.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
            <head><title>Chapter</title></head><body><h1>Chapter</h1>
                <span epub:type="pagebreak" id="page" title="1"/><p>${"Opening text. ".repeat(600)}</p>
                <h2 id="detail">Details</h2><p>A paragraph.</p>
            </body></html>`), "chapter.xhtml");
        book.end();
        await pipeline(book.outputStream, createWriteStream(path));
        await use(path);
    },
});

const sections = ["Table of Contents", "Landmarks", "Search", "Go to page", "Bookmarks", "Annotations"];

test.describe("EPUB without optional navigation lists", () => {
    test.use({ optionalLists: false });

    test("unavailable shortcuts and tabs are skipped, and empty sections keep a named heading", async ({ app, reader }) => {
        await expect.poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents()
            .find(wc => wc.getType() === "webview" && wc.getURL().includes("chapter.xhtml") && !wc.isLoading())
            ?.executeJavaScript("document.hasFocus()"))).toBe(true);
        // Exercise the shortcut in the host, then verify that Tab still follows the toolbar's focus order.
        await reader.keyboard.press("Control+t");
        const toolbar = reader.getByRole("navigation", { name: "toolbar" });
        await expect(toolbar).toBeFocused();
        await reader.keyboard.press("Control+Shift+p");
        await reader.keyboard.press("Tab");
        await expect(reader.getByRole("button", { name: /Close this reading window/ })).toBeFocused();
        const dialog = reader.getByRole("dialog", { name: "Navigation", exact: true });
        await expect(dialog).toBeHidden();
        await reader.keyboard.press("Control+n");
        const tabs = dialog.getByRole("tablist", { name: "Navigation" });
        await expect(tabs.getByRole("tab", { name: "Table of Contents" })).toBeFocused();
        for (const name of ["Landmarks", "Go to page"]) {
            await expect(tabs.getByRole("tab", { name })).toBeDisabled();
        }
        for (const name of ["Search", "Bookmarks", "Annotations"]) {
            await reader.keyboard.press("ArrowDown");
            await expect(tabs.getByRole("tab", { name })).toBeFocused();
            await checkSection(dialog, "tabpanel", name);
            const panel = dialog.getByRole("tabpanel", { name, exact: true });
            await expect(panel.getByRole("listitem")).toHaveCount(0);
            await expect(panel.getByRole("heading", { name: "", exact: true })).toHaveCount(0);
        }
        await reader.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
        await reader.keyboard.press("Control+n");
        await expect(tabs.getByRole("tab", { name: "Annotations" })).toBeFocused();
        await reader.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
        await reader.getByRole("button", { name: "Information", exact: true }).press("Enter");
        const details = reader.getByRole("dialog", { name: "About publication" });
        await expect(details.getByRole("heading", { level: 2 })).toHaveAccessibleName("Navigation sample");
        await expect(details.getByRole("heading", { name: "Publication Details", level: 3 })).toBeVisible();
        await expect(details.getByRole("heading", { name: "Description", exact: true })).toHaveCount(0);
        for (const heading of await details.getByRole("heading").all()) {
            await expect(heading).toHaveAccessibleName(/\S/);
        }
    });
});

test("TOC skips plain headings, identifies the current target and follows links and landmarks by keyboard", async ({ app, reader }) => {
    await expect(reader.locator("webview").first()).toBeVisible();
    const trigger = reader.getByRole("button", { name: "Navigation", exact: true });
    await trigger.press("Enter");
    const toc = reader.getByRole("tabpanel", { name: "Table of Contents" });
    const chapter = toc.getByRole("link", { name: "Chapter", exact: true });
    const details = toc.getByRole("link", { name: "Details", exact: true });
    await expect(toc.getByRole("heading", { name: "Part One", exact: true })).toBeVisible();
    await expect(toc.getByRole("link")).toHaveCount(2);
    await expect(chapter).toHaveAttribute("aria-current", "location");
    await chapter.press("Tab");
    await expect(details).toBeFocused();
    await reader.keyboard.press("Enter");
    await expect(toc).toBeHidden();
    await expect.poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .find(wc => wc.getType() === "webview" && wc.getURL().includes("chapter.xhtml"))
        ?.executeJavaScript("document.hasFocus() && document.activeElement.id"))).toBe("detail");
    await trigger.press("Enter");
    await expect(toc.locator("[aria-current=location]")).toHaveCount(1);
    await expect(details).toHaveAttribute("aria-current", "location");
    await reader.getByRole("tab", { name: "Landmarks" }).press("Enter");
    const start = reader.getByRole("link", { name: "Start", exact: true });
    await start.press("Enter");
    await expect(start).toBeHidden();
    await trigger.press("Enter");
    await reader.getByRole("tab", { name: "Table of Contents" }).press("Enter");
    await expect(chapter).toHaveAttribute("aria-current", "location");
});

async function checkSection(container: Locator, role: "region" | "tabpanel", name: string) {
    const title = container.getByRole("heading", { level: 1, includeHidden: true });
    await expect(title).toHaveCount(1);
    await expect(title).toHaveAccessibleName("Navigation");
    const heading = container.getByRole("heading", { level: 2, includeHidden: true });
    await expect(heading).toHaveCount(1);
    await expect(heading).toHaveAccessibleName(name);
    await expect(container.getByRole(role, { name, exact: true })).toBeVisible();
    await expect(container.locator('[role="region"]:not([aria-label]):not([aria-labelledby])')).toHaveCount(0);
}

test("Navigation names all six sections and retains keyboard focus in modal and docked layouts", async ({ reader }) => {
    await expect(reader.locator("webview").first()).toBeVisible();
    const trigger = reader.getByRole("button", { name: "Navigation", exact: true });
    await trigger.press("Enter");
    const dialog = reader.getByRole("dialog", { name: "Navigation", exact: true });
    const tabs = dialog.getByRole("tablist", { name: "Navigation", exact: true });
    await tabs.getByRole("tab", { name: sections[0] }).focus();
    for (const [index, name] of sections.entries()) {
        if (index) {
            await reader.keyboard.press("ArrowDown");
        }
        const tab = tabs.getByRole("tab", { name, exact: true });
        await expect(tab).toBeFocused();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        await checkSection(dialog, "tabpanel", name);
    }

    await dialog.getByRole("button", { name: "Dock panel to the right" }).press("Enter");
    const dock = reader.getByRole("region", { name: "Navigation", exact: true });
    await checkSection(dock, "region", "Annotations");
    const selector = dock.locator('[data-focus-id="reader-menu-docked-trigger"]');
    await expect(selector).toHaveAccessibleName(/Navigation/);
    for (const name of sections.slice(0, -1).reverse()) {
        await selector.press("Space");
        await expect(reader.getByRole("listbox")).toBeVisible();
        await reader.keyboard.press("ArrowUp");
        await reader.keyboard.press("Space");
        await expect(selector).toBeFocused();
        await expect(selector).toContainText(name);
        await checkSection(dock, "region", name);
    }
    await dock.getByRole("button", { name: "Close", exact: true }).press("Enter");
    await expect(dock).toBeHidden();
    await trigger.press("Enter");
    await expect(dock).toBeVisible();
    await expect(trigger).toBeFocused();
    await reader.keyboard.press("Control+Shift+b");
    const bookmarks = dock.getByRole("region", { name: "Bookmarks", exact: true });
    await expect(bookmarks).toBeFocused();
    await expect(bookmarks).toHaveCSS("outline-style", "solid");
    await dock.getByRole("button", { name: "Close", exact: true }).press("Enter");
    await expect(trigger).toBeFocused();
});
