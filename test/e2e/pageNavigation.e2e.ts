import { expect } from "@playwright/test";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { expectPositionAnnouncement, test } from "./fixtures";

test("follow an EPUB link and return to it through keyboard history", async ({ desktop }, info) => {
    const file = info.outputPath("linked.epub");
    await writeSelectionPublication(file, "pageList");
    await desktop.importBook(file);
    const reader = await desktop.openBook("pageList");
    await desktop.waitForChapter("page0.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 1/3");
    const view = reader.locator("webview[src*='/page0.xhtml']");
    await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript("document.querySelector('a').click()"));
    await desktop.waitForChapter("page2.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 3/3");
    await reader.keyboard.press("Control+Backspace");
    await desktop.waitForChapter("page0.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 1/3");
    await reader.keyboard.press("Control+Shift+Backspace");
    await desktop.waitForChapter("page2.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 3/3");
});

test("Shift-clicking the page arrows jumps between the first and last chapters", async ({ desktop }, info) => {
    const file = info.outputPath("arrows.epub");
    await writeSelectionPublication(file, "pageList");
    await desktop.importBook(file);
    const reader = await desktop.openBook("pageList");
    await desktop.waitForChapter("page0.xhtml");
    for (const [direction, page] of [["forward", "2"], ["backward", "0"]]) {
        await reader.getByRole("button", { name: "Go " + direction, exact: true }).click({ modifiers: ["Shift"] });
        await desktop.waitForChapter("page" + page + ".xhtml");
    }
});

test("the image viewer preserves alternative text, zooms both ways and returns to the fixed page", async ({ desktop }, info) => {
    const file = info.outputPath("panel.epub");
    await writeSelectionPublication(file, "image");
    await desktop.importBook(file);
    const reader = await desktop.openBook("image");
    await desktop.waitForChapter("page0.xhtml");
    const view = reader.locator("webview[src*='/page0.xhtml']");
    await expect(view).toBeVisible();
    const position = await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const rect = document.querySelector("img").getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`));
    // The first click outlines the image. Activating it again opens the viewer.
    await view.click({ position, modifiers: ["Shift"] });
    await view.click({ position });
    const viewer = reader.getByRole("dialog", { name: "Image viewer (zoom)" });
    const image = viewer.getByRole("img", { name: "Panel" });
    await expect(image).toBeVisible();
    const scale = () => image.evaluate(el => el.getBoundingClientRect().width / el.clientWidth);
    await expect.poll(scale).toBeCloseTo(1);
    for (const direction of ["In", "Out"]) {
        await viewer.getByTitle("Zoom " + direction).click();
        if (direction === "In") await expect.poll(scale).toBeGreaterThan(1.1);
        else await expect.poll(scale).toBeLessThan(0.9);
        await viewer.getByTitle("Reset Zoom").click();
        await expect.poll(scale).toBeCloseTo(1);
    }
    await reader.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(view).toBeVisible();
});

test("Japanese search skips pronunciation guides and embedded CSS and cycles across chapters", async ({ desktop }, info) => {
    const file = info.outputPath("ruby.epub");
    await writeSelectionPublication(file, "ruby");
    await desktop.importBook(file);
    const reader = await desktop.openBook("ruby");
    await desktop.waitForChapter("page0.xhtml");
    await reader.getByRole("button", { name: "Search publication" }).click();
    const input = reader.getByRole("searchbox");
    await input.fill("新聞");
    await input.press("Enter");
    const matches = reader.getByRole("button", { name: "2 matches", exact: true });
    await expect(matches).toBeEnabled();
    await matches.click();
    const panel = reader.getByRole("tabpanel", { name: "Search" });
    const results = panel.locator("a[data-href]");
    await expect(results).toHaveCount(2);
    await results.first().press("Enter");
    await expect(panel).toBeHidden();
    await reader.keyboard.press("F3");
    await desktop.waitForChapter("page1.xhtml");
    await reader.keyboard.press("Shift+F3");
    await desktop.waitForChapter("page0.xhtml");
    for (const term of ["しんぶん", "privateStyle"]) {
        await reader.keyboard.press("Control+f");
        await expect(input).toBeFocused();
        await input.fill(term);
        await input.press("Enter");
        await expect(reader.getByRole("button", { name: "no matches" })).toBeDisabled();
        await input.press("Escape");
        await expect(input).toBeHidden();
    }
});

test("Go to page leaves navigation closed for a reflowable EPUB without a page list", async ({ desktop }, info) => {
    const file = info.outputPath("ruby.epub");
    await writeSelectionPublication(file, "ruby");
    await desktop.importBook(file);
    const reader = await desktop.openBook("ruby");
    await desktop.waitForChapter("page0.xhtml");
    const navigation = reader.getByRole("button", { name: "Navigation", exact: true });
    await navigation.press("Control+Shift+p");
    await expect(navigation).toHaveAttribute("aria-pressed", "false");
    await expect(navigation).toBeFocused();
    await navigation.click();
    await expect(reader.getByRole("tab", { name: "Go to page" })).toBeDisabled();
    await expect(reader.getByRole("tab", { name: "Table of Contents" })).toHaveAttribute("aria-selected", "true");
});

for (const [kind, page] of [["spread", "3"], ["pageList", "13"], ["fixedLabels", "13"]] as const) {
    test(`Go to page uses ${kind === "spread" ? "fixed-layout spine numbers" : kind === "pageList" ? "EPUB page labels" : "fixed-layout labels"}`, async ({ desktop }, info) => {
        const path = info.outputPath(kind + ".epub");
        await writeSelectionPublication(path, kind);
        await desktop.importBook(path);
        const reader = await desktop.openBook(kind);
        await expect(reader.locator("webview[src*='/page0.xhtml']")).toBeVisible();
        await reader.getByRole("button", { name: "Navigation", exact: true }).click();
        const tab = reader.getByRole("tab", { name: "Go to page" });
        await expect(tab).toBeEnabled();
        await tab.click();
        const input = reader.getByRole("combobox", { name: "Enter page number" });
        const go = reader.getByRole("button", { name: "Go to", exact: true });
        for (const invalid of ["99", "2.5", "2x"]) {
            await input.fill(invalid);
            await go.click();
            await expect(reader.getByRole("alert").filter({ hasText: "Page break does not exist" })).toBeVisible();
            await expect(tab).toBeVisible();
        }
        await input.fill(page);
        await reader.getByRole("option", { name: page, exact: true }).click();
        await expect(input).toHaveValue(page);
        await go.click();
        await expect(tab).toBeHidden();
        await expect(reader.locator("webview[src*='/page2.xhtml']")).toBeVisible();
        await reader.keyboard.press("Control+Shift+p");
        await expect(input).toBeFocused();
        await expect(reader.locator("#reader-menu-tab-gotopage-label")).toContainText(page);
    });
}
