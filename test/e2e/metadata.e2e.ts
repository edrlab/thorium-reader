import { expect } from "@playwright/test";
import { thoriumWindow } from "../accessibility/fixtures";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { expectPositionAnnouncement, test } from "./fixtures";

test("filter on secondary contributors and languages, then open a title from the table", async ({ desktop }, info) => {
    const bilingual = info.outputPath("bilingual.epub");
    const english = info.outputPath("columns.epub");
    await writeSelectionPublication(bilingual, "bilingual");
    await writeSelectionPublication(english, "columns");
    await desktop.importBook(bilingual, english);
    const { library } = desktop;
    await expect(library.getByRole("main").getByText("bilingual", { exact: true }).first()).toBeVisible();
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    await library.getByRole("button", { name: "Table", exact: true }).click();
    const table = library.getByRole("table");
    const rows = table.locator("tbody tr");
    const row = rows.filter({ hasText: "bilingual" });
    await expect(rows).toHaveCount(2);
    await expect(row).toContainText("Emily Reed");
    await expect(row).toContainText("First Press");
    for (const [label, column] of [["Max Blanc", "Author"], ["Éditions d'Avril", "Publisher"], ["Français (French) (fr)", "Language"]]) {
        await row.getByTitle(label + " (Search)", { exact: true }).press("Enter");
        const search = table.getByRole("searchbox", { name: "Search (" + column + ")" });
        await expect(search).toHaveValue(label);
        await expect(rows).toHaveCount(1);
        await search.fill("");
        await search.press("Enter");
        await expect(rows).toHaveCount(2);
    }
    await row.getByText("bilingual", { exact: true }).press("Enter");
    const reader = await thoriumWindow(desktop.app, "reader");
    await expect(reader.locator("webview[src*='/page0.xhtml']")).toBeVisible();
    await expectPositionAnnouncement(reader, "Progression = 1/1");
    await reader.getByRole("button", { name: "Information", exact: true }).click();
    await expect(reader.getByRole("dialog")).toContainText("Max Blanc");
    await reader.keyboard.press("Escape");
    await desktop.closeReader(reader);
    await expect(rows).toHaveCount(2);
    await expect(row).toContainText("Max Blanc");
});
