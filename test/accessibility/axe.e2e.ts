import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { scan } from "./axe";
import { accessibilityTree, expectRenderedIcons } from "./accessibilityTree";
import { openPreface, test } from "./fixtures";

async function expectChapter(reader: Page, app: ElectronApplication, id: number, title: string) {
    const nodes = await accessibilityTree(reader);
    const viewport = nodes.find(n => n.role?.value === "group" && n.name?.value === "Accessible EPUB 3");
    expect(viewport).toBeDefined();
    const ancestors: string[] = [];
    for (let node = nodes.find(n => n.role?.value === "Iframe"); node; ) {
        ancestors.push(node.nodeId);
        const parent = node.parentId;
        node = nodes.find(n => n.nodeId === parent);
    }
    expect(ancestors).toContain(viewport.nodeId);
    const guest = await app.evaluate(async ({ webContents }, guestId) => {
        const client = webContents.fromId(guestId).debugger;
        client.attach();
        try {
            const { nodes } = await client.sendCommand("Accessibility.getFullAXTree");
            return nodes.filter((n: { role: { value: string } }) =>
                ["RootWebArea", "heading"].includes(n.role.value))
                .map((n: { name: { value: string } }) => n.name.value);
        } finally {
            client.detach();
        }
    }, id);
    expect(guest.slice(0, 2)).toEqual([title, title]);
}

test("axe checks the reader, live EPUB and library in separate documents", async ({ library, reader, app }) => {
    const id = await openPreface(reader, app);
    await expectChapter(reader, app, id, "Preface");
    for (const page of [reader, library]) {
        await expectRenderedIcons(page);
    }
    await scan(reader, app, "Reader");
    await scan(reader, app, "EPUB Preface", id);
    await reader.keyboard.press("Control+PageDown");
    const next = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .find(wc => wc.getType() === "webview" && wc.getURL().includes("/pr01s02.xhtml") && !wc.isLoading())?.id);
    await expect.poll(next).toBeTruthy();
    await expect.poll(() => reader.evaluate(() => document.activeElement?.tagName)).toBe("WEBVIEW");
    await expectChapter(reader, app, await next(), "Using Code Examples");
    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    await expect(reader.getByRole("tablist")).toBeVisible();
    await scan(reader, app, "Navigation");
    await reader.keyboard.press("Escape");
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    const book = library.getByRole("button", { name: "Accessible EPUB 3 Matt Garrish", exact: true }).first();
    await expect(book).toBeVisible();
    await expect(book.locator("img")).toHaveAttribute("alt", "");
    await expect(book.locator("img[tabindex], img[role]")).toHaveCount(0);
    await scan(library, app, "Home");
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    await library.getByRole("button", { name: /Menu.*Accessible EPUB 3/ }).first().press("Enter");
    await expect(library.getByRole("button", { name: "About publication" })).toBeFocused();
    await scan(library, app, "Book menu", "dialog");
    await library.getByRole("button", { name: "About publication" }).press("Enter");
    const details = library.getByRole("dialog", { name: "About publication" });
    await expect(details).toBeVisible();
    await scan(library, app, "About publication");
    await library.keyboard.press("Escape");
    await expect(details).toBeHidden();
    await expect(library.getByRole("button", { name: "About publication" })).toBeFocused();
    await library.keyboard.press("Escape");
    await expect(library.getByRole("main")).toBeVisible();
    await scan(library, app, "All publications");
    await library.getByRole("button", { name: "Table", exact: true }).press("Enter");
    await expect(library.getByRole("table").first()).toBeVisible();
    await scan(library, app, "Table");
});
