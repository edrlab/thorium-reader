import { expect, type Page } from "@playwright/test";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { test } from "./fixtures";

function pdfLayout(reader: Page) {
    // PDF.js renders adjacent pages too. Check the page actually occupying the viewport.
    return reader.locator("webview[src*='/web/viewer.html']").evaluate(el =>
        (el as Electron.WebviewTag).executeJavaScript(`(() => {
            const page = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest(".page[data-page-number]");
            const rect = page?.querySelector("canvas")?.getBoundingClientRect();
            if (!rect?.width) return;
            return {
                page: Number(page.dataset.pageNumber),
                // PDF.js adds a page border outside the scaled canvas.
                fits: rect.height <= innerHeight && rect.height >= innerHeight * 0.95,
                fillsWidth: rect.width >= innerWidth * 0.9 && rect.width <= innerWidth,
                width: rect.width,
            };
        })()`));
}

test("PDF adapts to window width and restores the selected page and zoom after restart", { tag: "@smoke" }, async ({ desktop }, info) => {
    const title = "Three pages";
    const file = info.outputPath(title + ".pdf");
    await writeSelectionPublication(file, "pdf");
    await desktop.importBook(file);
    const reader = await desktop.openBook(title);
    await desktop.resize(reader, 1100, 700);
    await expect.poll(() => pdfLayout(reader)).toMatchObject({ page: 1, fits: true, fillsWidth: false });

    await reader.getByRole("button", { name: "Reader settings" }).click();
    await reader.getByRole("tab", { name: "Zoom" }).click();
    const width = reader.getByRole("radio", { name: "page width" });
    await width.press("Space");
    await expect(width).toBeChecked();
    await reader.keyboard.press("Escape");
    await expect(width).toBeHidden();
    await expect.poll(() => pdfLayout(reader)).toMatchObject({ page: 1, fits: false, fillsWidth: true });

    const wide = await pdfLayout(reader);
    await desktop.resize(reader, 840, 700);
    await expect.poll(async () => (await pdfLayout(reader))?.width).toBeLessThan(wide.width);
    await expect.poll(() => pdfLayout(reader)).toMatchObject({ page: 1, fillsWidth: true });

    const navigation = reader.getByRole("button", { name: "Navigation", exact: true });
    const goToPage = reader.getByRole("tab", { name: "Go to page" });
    await navigation.click();
    await goToPage.click();
    const pageNumber = reader.getByRole("combobox", { name: "Enter page number" });
    const go = reader.getByRole("button", { name: "Go to", exact: true });
    const expectInvalidPage = async (invalid: string) => {
        await pageNumber.fill(invalid);
        await go.click();
        await expect(reader.getByRole("alert").filter({ hasText: "Page break does not exist" })).toBeVisible();
        await expect(go).toBeVisible();
    };
    await expectInvalidPage("4");
    await test.step.skip("TODO #4326: reject malformed PDF page numbers", async () => {
        await expectInvalidPage("2x");
        await expectInvalidPage("2.5");
    });
    await pageNumber.fill("2");
    await reader.getByRole("option", { name: "2", exact: true }).click();
    await go.click();
    await expect(go).toBeHidden();
    await expect.poll(() => pdfLayout(reader)).toMatchObject({ page: 2, fillsWidth: true });

    await navigation.click();
    await goToPage.click();
    await expect(reader.getByText("Current page: 2/3", { exact: true })).toBeVisible();
    await reader.keyboard.press("Escape");
    await expect(goToPage).toBeHidden();
    await reader.keyboard.press("Control+Shift+k");
    await expect(reader.locator("[aria-live]").filter({ hasText: "Progression =" }))
        .toContainText("Current page: 2/3 -- Progression = 67%");
    await reader.keyboard.press("Control+Shift+i");
    const infoDialog = reader.getByRole("dialog");
    await expect(infoDialog).toContainText("Current page: 2/3");
    await expect(infoDialog).toContainText("67%");
    await reader.keyboard.press("Escape");
    await expect(infoDialog).toBeHidden();
    await desktop.closeReader(reader);
    await desktop.restart();
    const reopened = await desktop.openBook(title);
    await expect.poll(() => pdfLayout(reopened)).toMatchObject({ page: 2, fillsWidth: true });
});
