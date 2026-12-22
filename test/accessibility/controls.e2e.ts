import { expect } from "@playwright/test";
import { test } from "./fixtures";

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
