import { expect, type ElectronApplication } from "@playwright/test";
import { applyTextSpacing, selectPreface, setAppZoom, test } from "./fixtures";
import { expectContrast } from "./contrast";

async function expectFocusedChapter(app: ElectronApplication, href: string) {
    await expect.poll(() => app.evaluate(({ webContents }, chapter) => webContents.getAllWebContents()
        .find(wc => wc.getType() === "webview" && wc.getURL().includes(chapter) && !wc.isLoading())
        ?.executeJavaScript("document.hasFocus()"), href)).toBe(true);
}

test("the search panel marks just the matching text and Enter follows the result", async ({ reader, app }) => {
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
    const link = excerpt.getByRole("link");
    const href = await link.getAttribute("data-href");
    expect(href).toBeTruthy();
    await link.focus();
    const backgrounds = new Set<string>();
    for (const theme of ["light", "dark"]) {
        await reader.evaluate(value => document.body.dataset.theme = value, theme);
        await expectContrast(match);
        backgrounds.add(await match.evaluate(el => getComputedStyle(el).backgroundColor));
        await expect(link).toBeFocused();
    }
    expect(backgrounds.size).toBe(2);
    await link.press("Enter");
    await expect(results).toBeHidden();
    await expectFocusedChapter(app, href);
});

for (const { kind, shortcut, tag } of [
    { kind: "Annotation", shortcut: "Alt+Shift+a", tag: "Opening" },
    { kind: "Bookmark", shortcut: "Alt+Shift+b", tag: "Introduction" },
]) {
    test(`${kind} exposes its metadata, restores focus after cancelling deletion and reopens its chapter`, async ({ reader, app }) => {
        const { selection } = await selectPreface(reader, app);
        await reader.keyboard.press(shortcut);
        const editor = reader.getByRole("dialog", { name: kind, exact: true });
        await editor.getByRole("textbox", { name: kind + " note" }).fill(kind + " on the preface");
        const input = editor.getByRole("combobox", { name: "Tag" });
        await input.fill(tag);
        await input.press("Tab");
        await editor.getByRole("button", { name: "Save", exact: true }).click();
        await expect(editor).toBeHidden();
        await expect.poll(selection).toMatchObject({ focused: true });

        await reader.keyboard.press("Control+PageDown");
        await expectFocusedChapter(app, "/pr01s02.xhtml");
        await applyTextSpacing(reader);
        await setAppZoom(app, reader, 2);
        await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
        const tab = kind + "s";
        await reader.getByRole("tab", { name: tab, exact: true }).press("Enter");
        const panel = reader.getByRole("tabpanel", { name: tab });
        const card = panel.locator("ol > li");
        await expect(card.getByRole("button", { name: "Tag " + tag, exact: true })).toBeVisible();
        await expect(card).toContainText(/Modification date\s+\d{2}\/\d{2}\/\d{4}/);
        await expect(card).toContainText(/Progression\s+\d+%/);
        const snapshot = await card.ariaSnapshot();
        expect(snapshot).toContain("Modification date");
        expect(snapshot).toContain("Progression");
        await expect(card.locator("svg:not([aria-hidden=true])")).toHaveCount(0);
        const jump = card.getByRole("button", { name: /^Go to the content/ });
        await jump.focus();
        await reader.keyboard.press("Tab");
        const filter = card.getByRole("button", { name: "Tag " + tag, exact: true });
        await expect(filter).toBeFocused();
        await expect(filter).toHaveCSS("outline-style", "solid");
        const feedback = panel.getByRole("status");
        await expect(feedback).toBeEmpty();
        await reader.keyboard.press("Space");
        await expect(feedback).toHaveText(`Filter by Tag: ${tag}. 1 match`);
        await expect(feedback).toHaveAttribute("aria-atomic", "true");
        await expect(filter).toBeFocused();
        await expect(panel.getByRole("button", { name: "Filter Options (1)", exact: true })).toBeVisible();
        const edit = card.getByRole("button", { name: "Edit", exact: true });
        for (const action of ["Cancel", "Save"]) {
            await edit.press("Enter");
            await expect(edit).not.toHaveAttribute("aria-describedby");
            await card.getByRole("button", { name: action, exact: true }).press("Enter");
            await expect(edit).toBeFocused();
            await expect(edit).toHaveAttribute("aria-describedby", await jump.getAttribute("id"));
        }
        const remove = card.getByRole("button", { name: "Delete", exact: true });
        await reader.keyboard.press("Tab");
        await expect(remove).toBeFocused();
        const dialog = reader.getByRole("dialog", { name: "Delete", exact: true });
        for (const dismiss of ["Escape", "Enter"]) {
            await reader.keyboard.press("Enter");
            await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
            await expect(dialog.getByRole("button", { name: "Delete" })).toBeVisible();
            await reader.keyboard.press(dismiss);
            await expect(dialog).toBeHidden();
            await expect(remove).toBeFocused();
        }
        await jump.press("Enter");
        await expect(card).toBeHidden();
        await expectFocusedChapter(app, "/pr01.xhtml");

        await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
        await reader.getByRole("tab", { name: tab, exact: true }).press("Enter");
        await remove.press("Enter");
        await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
        await reader.keyboard.press("Tab");
        await expect(dialog.getByRole("button", { name: "Delete" })).toBeFocused();
        await reader.keyboard.press("Enter");
        await expect(dialog).toBeHidden();
        await expect(card).toHaveCount(0);
        await expect(panel).toBeVisible();
        await expect.poll(() => panel.evaluate(el => el.contains(document.activeElement))).toBe(true);
    });
}
