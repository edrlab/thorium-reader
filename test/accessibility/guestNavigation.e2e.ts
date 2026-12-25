import { expect, type ElectronApplication } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { test } from "./fixtures";

test.use({
    publicationPath: async ({}, use, info) => {
        const path = info.outputPath("links.epub");
        const book = new ZipFile();
        book.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
        book.addBuffer(Buffer.from(`<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
            <rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles>
        </container>`), "META-INF/container.xml");
        book.addBuffer(Buffer.from(`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                <dc:identifier id="id">guest-navigation</dc:identifier><dc:title>Guest navigation</dc:title>
                <dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
            </metadata>
            <manifest>
                <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
                <item id="first" href="first.xhtml" media-type="application/xhtml+xml"/>
                <item id="second" href="second.xhtml" media-type="application/xhtml+xml"/>
            </manifest>
            <spine><itemref idref="first"/><itemref idref="second"/></spine>
        </package>`), "package.opf");
        book.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
            <head><title>Contents</title></head><body>
                <nav epub:type="toc"><ol><li><a href="first.xhtml#intro">Introduction</a></li>
                <li><a href="second.xhtml">Endnotes</a></li></ol></nav>
            </body></html>`), "nav.xhtml");
        book.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en">
            <head><title>Introduction</title></head><body><h1 id="intro">Introduction</h1>
                <a id="local" href="#later">Skip ahead</a>
                <a id="chapter" href="second.xhtml#notes">Open notes</a>
                <p id="early">First occurrence of kestrel in the introduction.</p>
                ${"<p>The path leads uphill between two old trees and a hedge.</p>".repeat(100)}
                <p id="later">Second occurrence of kestrel near the conclusion.</p>
            </body></html>`), "first.xhtml");
        book.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en">
            <head><title>Endnotes</title></head><body><h1 id="notes">Endnotes</h1>
                <p>Additional reading.</p>
            </body></html>`), "second.xhtml");
        book.end();
        await pipeline(book.outputStream, createWriteStream(path));
        await use(path);
    },
});

function guestFocus(app: ElectronApplication) {
    return app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .find(wc => wc.getType() === "webview" && !wc.isLoading() && wc.getURL().includes(".xhtml"))
        ?.executeJavaScript("document.hasFocus() && [document.title, document.activeElement.id || document.activeElement.tagName]"));
}

test("Tab and Shift+Tab traverse real EPUB links, leave the guest and return to activate a chapter", async ({ app, reader }) => {
    await expect.poll(() => guestFocus(app)).toEqual(["Introduction", "intro"]);
    // Playwright's host Tab re-enters the webview. Route guest keystrokes to the focused WebContents.
    const pressInGuest = (key: "Tab" | "Shift+Tab" | "Enter") => app.evaluate(({ webContents }, name) => {
        const guest = webContents.getAllWebContents().find(wc => wc.getType() === "webview" && wc.getURL().includes("first.xhtml"));
        const keyCode = name === "Enter" ? "Enter" : "Tab";
        const modifiers: Electron.KeyboardInputEvent["modifiers"] = name === "Shift+Tab" ? ["shift"] : [];
        guest.sendInputEvent({ type: "keyDown", keyCode, modifiers });
        guest.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    }, key);
    const zen = reader.getByRole("button", { name: "Zen mode", exact: true });
    const next = reader.getByRole("button", { name: "Go backward", exact: true });
    await zen.press("Tab");
    await expect.poll(() => guestFocus(app)).toEqual(["Introduction", "local"]);
    await pressInGuest("Tab");
    await expect.poll(() => guestFocus(app)).toEqual(["Introduction", "chapter"]);
    await pressInGuest("Shift+Tab");
    await expect.poll(() => guestFocus(app)).toEqual(["Introduction", "local"]);
    await pressInGuest("Shift+Tab");
    await expect(zen).toBeFocused();
    await reader.keyboard.press("Tab");
    await expect.poll(() => guestFocus(app)).toEqual(["Introduction", "local"]);
    await pressInGuest("Tab");
    await expect.poll(() => guestFocus(app)).toEqual(["Introduction", "chapter"]);
    await pressInGuest("Tab");
    await expect(next).toBeFocused();
    await reader.keyboard.press("Shift+Tab");
    await expect.poll(() => guestFocus(app)).toEqual(["Introduction", "chapter"]);
    await pressInGuest("Enter");
    await expect.poll(() => guestFocus(app)).toEqual(["Endnotes", "notes"]);
    await expect(reader.getByRole("group", { name: "Guest navigation", exact: true })).toBeVisible();
    const headings = await app.evaluate(async ({ webContents }) => {
        const client = webContents.getAllWebContents().find(wc =>
            wc.getType() === "webview" && wc.getURL().includes("/second.xhtml")).debugger;
        client.attach();
        try {
            const { nodes } = await client.sendCommand("Accessibility.getFullAXTree");
            return nodes.filter((node: { role: { value: string } }) =>
                ["RootWebArea", "heading"].includes(node.role.value))
                .map((node: { name: { value: string } }) => node.name.value);
        } finally {
            client.detach();
        }
    });
    expect(headings.slice(0, 2)).toEqual(["Endnotes", "Endnotes"]);
});

test("activating the second search match reveals its paragraph instead of the earlier match in the same chapter", async ({ app, reader }) => {
    const visibleMatch = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .find(wc => wc.getType() === "webview" && !wc.isLoading() && wc.getURL().includes("/first.xhtml"))
        ?.executeJavaScript(`document.hasFocus() && ["early", "later"].filter(id => {
            const rect = document.getElementById(id).getBoundingClientRect();
            return rect.right > 0 && rect.left < innerWidth && rect.bottom > 0 && rect.top < innerHeight;
        })`));
    await expect.poll(visibleMatch).toEqual(["early"]);
    await reader.getByRole("button", { name: "Search publication" }).press("Enter");
    const query = reader.getByRole("searchbox");
    await query.fill("kestrel");
    await query.press("Enter");
    await reader.getByRole("button", { name: "2 matches", exact: true }).press("Enter");
    const results = reader.getByRole("tabpanel", { name: "Search" }).getByRole("link");
    await expect(results).toHaveCount(2);
    await expect(results.last()).toContainText("near the conclusion");
    await results.first().press("Tab");
    await expect(results.last()).toBeFocused();
    await reader.keyboard.press("Enter");
    await expect(results.last()).toBeHidden();
    await expect.poll(visibleMatch).toEqual(["later"]);
});
