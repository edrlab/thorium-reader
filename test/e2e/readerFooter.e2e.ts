import { expect } from "@playwright/test";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { test } from "./fixtures";

for (const kind of ["pageList", "spread", "pdf"] as const) {
    test(`navigate the ${kind} reading track and finish the publication`, async ({ desktop }, info) => {
        const path = info.outputPath(kind + (kind === "pdf" ? ".pdf" : ".epub"));
        await writeSelectionPublication(path, kind);
        await desktop.importBook(path);
        const reader = await desktop.openBook(kind);
        await desktop.resize(reader, 960, 680);
        const markers = reader.locator("span[role=button][data-index]");
        await expect(markers).toHaveCount(3);
        const finish = reader.getByRole("button", { name: "Mark as read" });
        await expect(finish).toBeHidden();
        await markers.last().hover();
        await markers.last().click();
        await expect(finish).toBeVisible();
        if (kind === "pageList") {
            await expect(reader.locator("webview[src*='/page2.xhtml']")).toBeVisible();
            await reader.mouse.wheel(0, -120);
            await expect(reader.locator("webview[src*='/page1.xhtml']")).toBeVisible();
            await expect(finish).toBeHidden();
            await markers.first().click();
            await expect(reader.locator("webview[src*='/page0.xhtml']")).toBeVisible();
            await reader.mouse.wheel(0, 120);
            await expect(reader.locator("webview[src*='/page1.xhtml']")).toBeVisible();
            await reader.keyboard.press("Control+Home");
            await expect(reader.locator("webview[src*='/page0.xhtml']")).toBeVisible();
            await reader.keyboard.press("Control+End");
            await expect(reader.locator("webview[src*='/page2.xhtml']")).toBeVisible();
        }
        await finish.click();
        await expect.poll(() => reader.isClosed()).toBe(true);
        const { library } = desktop;
        await library.getByRole("button", { name: "All publications", exact: true }).click();
        await library.getByRole("button", { name: "Table", exact: true }).click();
        await expect(library.getByRole("row").filter({ hasText: kind })).toContainText("Finished");
    });
}
