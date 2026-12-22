import { expect } from "@playwright/test";
import { test } from "./fixtures";

test("shortcut search announces empty results and restores the commands", async ({ reader, library }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await library.getByRole("button", { name: "Application Settings" }).click();
    await library.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    const search = library.getByPlaceholder("Type to search a shortcut");
    const status = library.getByRole("tabpanel", { name: "Keyboard shortcuts" }).getByRole("status");
    await expect(status).toHaveCount(1);
    await search.fill("absent-command-4244");
    await expect(status).toHaveText("No shortcut found with this label");
    await expect(search).toBeFocused();
    await search.fill("caret browsing");
    await expect(status).toBeEmpty();
    await expect(library.getByRole("button", { name: /Edit .*Toggle caret browsing/i })).toHaveAccessibleDescription("F7");
    await expect(library.locator("svg metadata > *")).toHaveCount(0);
});
