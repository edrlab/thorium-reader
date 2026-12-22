import { expect } from "@playwright/test";
import { selectPreface, test } from "./fixtures";

test("the search panel marks just the matching text in a flat results list", async ({ reader }) => {
    await reader.getByRole("button", { name: "Search publication" }).click();
    const search = reader.getByRole("searchbox");
    await search.fill("Preface");
    await search.press("Enter");
    const matches = /^\d+ match(?:es)?$/;
    await reader.getByRole("button", { name: matches }).press("Enter");

    const results = reader.getByRole("tabpanel", { name: "Search" }).getByRole("list", { name: matches });
    const excerpt = results.getByRole("listitem").filter({ has: reader.locator("mark") }).first();
    const match = excerpt.getByRole("link").locator("mark");
    await expect(match).toBeVisible();
    await expect(match).toHaveText(/^preface$/i);
    await expect(results.locator("li[aria-level]")).toHaveCount(0);
    await expect(excerpt).toContainText(/\.\.\..*preface.*\.\.\./i);
});

test("bookmark and annotation cards expose their date, progression and tag", async ({ reader, app }) => {
    const { selection } = await selectPreface(reader, app);
    const entries = [
        { kind: "Annotation", shortcut: "Alt+Shift+a", tag: "Opening" },
        { kind: "Bookmark", shortcut: "Alt+Shift+b", tag: "Introduction" },
    ];
    for (const { kind, shortcut, tag } of entries) {
        await reader.keyboard.press(shortcut);
        const editor = reader.getByRole("dialog", { name: kind, exact: true });
        await editor.getByRole("textbox", { name: kind + " note" }).fill(kind + " on the preface");
        const input = editor.getByRole("combobox", { name: "Tag" });
        await input.fill(tag);
        await input.press("Tab");
        await editor.getByRole("button", { name: "Save", exact: true }).click();
        await expect(editor).toBeHidden();
        await expect.poll(selection).toMatchObject({ focused: true });
    }

    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    for (const { kind, tag } of entries) {
        const tab = kind + "s";
        await reader.getByRole("tab", { name: tab, exact: true }).click();
        const card = reader.getByRole("tabpanel", { name: tab }).locator("ol > li");
        await expect(card.getByRole("button", { name: "Tag " + tag, exact: true })).toBeVisible();
        await expect(card).toContainText(/Modification date\s+\d{2}\/\d{2}\/\d{4}/);
        await expect(card).toContainText(/Progression\s+\d+%/);
        const snapshot = await card.ariaSnapshot();
        expect(snapshot).toContain("Modification date");
        expect(snapshot).toContain("Progression");
        await expect(card.locator("svg:not([aria-hidden=true])")).toHaveCount(0);
    }
});
