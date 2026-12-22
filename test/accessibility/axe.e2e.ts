import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { openPreface, test } from "./fixtures";

const axe = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

async function scan(page: Page, app: ElectronApplication, name: string, guestId?: number) {
    const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
    if (!guestId) {
        tags.push("best-practice");
    }
    const script = axe + `
        ;axe.run(document, { runOnly: { type: "tag", values: ${JSON.stringify(tags)} } })
            .then(r => ({
                passed: r.passes.length,
                violations: r.violations.map(v => ({
                    id: v.id, nodes: v.nodes.map(n => [n.target, n.failureSummary])
                }))
            }))
    `;
    // Each Electron guest has its own document and accessibility tree.
    const id = guestId ?? await (await app.browserWindow(page)).evaluate(win => win.webContents.id);
    const result = await app.evaluate(({ webContents }, { wc, code }) =>
        webContents.fromId(wc).executeJavaScriptInIsolatedWorld(525, [{ code }]), { wc: id, code: script });
    expect(result.passed, name).toBeGreaterThan(0);
    expect.soft(result.violations, name).toEqual([]);
}

test("axe checks the reader, live EPUB and library in separate documents", async ({ library, reader, app }) => {
    const id = await openPreface(reader, app);
    const root = await reader.context().newCDPSession(reader);
    try {
        const { nodes } = await root.send("Accessibility.getFullAXTree");
        const viewport = nodes.find(n => n.role?.value === "group" && n.name?.value === "Accessible EPUB 3");
        expect(viewport).toBeDefined();
        const ancestors: string[] = [];
        for (let node = nodes.find(n => n.role?.value === "Iframe"); node; ) {
            ancestors.push(node.nodeId);
            const parent = node.parentId;
            node = nodes.find(n => n.nodeId === parent);
        }
        expect(ancestors).toContain(viewport.nodeId);
    } finally {
        await root.detach();
    }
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
    expect(guest.slice(0, 2)).toEqual(["Preface", "Preface"]);
    for (const page of [reader, library]) {
        expect(await page.locator("svg symbol").count()).toBeGreaterThan(0);
        await expect(page.locator("svg metadata > *, svg namedview")).toHaveCount(0);
    }
    await scan(reader, app, "Reader");
    await scan(reader, app, "EPUB Preface", id);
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
