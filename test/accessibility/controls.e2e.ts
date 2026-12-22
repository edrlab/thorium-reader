import { expect } from "@playwright/test";
import { test } from "./fixtures";

for (const viaCover of [false, true]) {
    test("the library table opens the publication " + (viaCover ? "by clicking its cover" : "from a single title tab stop"), async ({ app, library, reader }) => {
        await reader.getByRole("button", { name: /Close this reading window/ }).click();
        await library.bringToFront();
        await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
        await library.getByRole("button", { name: "Table", exact: true }).press("Enter");

        const table = library.getByRole("table", { name: "All publications" });
        const row = table.getByRole("row").filter({ hasText: "Accessible EPUB 3" });
        const title = row.getByRole("button", { name: "Accessible EPUB 3", exact: true });
        const cover = row.getByRole("img", { name: "Accessible EPUB 3 (cover image)", exact: true });
        if (!viaCover) {
            await title.focus();
            await library.keyboard.press("Shift+Tab");
            await expect(row.locator(":focus")).toHaveCount(0);
            await library.keyboard.press("Tab");
            await expect(title).toBeFocused();
        }
        await expect(cover).toBeVisible();

        const [opened] = await Promise.all([
            app.waitForEvent("window"),
            viaCover ? cover.click() : library.keyboard.press("Enter"),
        ]);
        await expect(opened).toHaveTitle(/Accessible EPUB 3/);
        await expect(opened.locator("webview").first()).toBeVisible();
    });
}

test("the keyboard shortcut editor has a labeled key selector and capture field", async ({ library, reader }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await expect(library.getByRole("navigation").getByRole("heading", { name: "All publications" })).toHaveCount(0);
    await library.getByRole("button", { name: "Application Settings" }).click();
    await library.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    const tooltips = library.getByRole("checkbox", { name: "Disable keyboard shortcuts tooltips" });
    const initial = await tooltips.isChecked();
    await tooltips.press("Space");
    await expect(tooltips).toBeChecked({ checked: !initial });
    await expect(tooltips).toBeFocused();
    await library.getByRole("button", { name: /Edit .*Toggle caret browsing/i }).press("Enter");
    await expect(library.getByRole("combobox", { name: /Select a key/ })).toBeVisible();
    await expect(library.getByRole("textbox", { name: /Press a key combination/ })).toBeVisible();
});

test("Navigation has a single heading and the TTS highlight groups have distinct names", async ({ reader }) => {
    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    const dialog = reader.getByRole("dialog", { name: "Navigation" });
    await expect(dialog.getByRole("heading", { name: "Navigation", exact: true })).toHaveCount(1);
    await expect(reader.getByRole("heading", { name: "Navigation", exact: true, includeHidden: true })).toHaveCount(1);
    await reader.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await reader.getByRole("button", { name: "TTS options" }).press("Enter");
    for (const name of ["Main colour", "Word colour"]) {
        await expect(reader.getByRole("radiogroup", { name, exact: true })).toBeVisible();
    }
    const preview = reader.locator("details:has(summary)").filter({ hasText: /preview/i });
    await expect(preview).not.toHaveAttribute("aria-hidden", "true");
    await preview.locator("summary").press("Space");
    await expect(preview).toHaveAttribute("open", "");
});
