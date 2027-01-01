import { expect } from "@playwright/test";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { test } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

test("chapter markers divide the reading track and place their previews above the footer", { tag: "@layout" }, async ({ desktop }, info) => {
    const path = info.outputPath("pageList.epub");
    await writeSelectionPublication(path, "pageList");
    await desktop.importBook(path);
    const reader = await desktop.openBook("pageList");
    await desktop.waitForChapter("page0.xhtml");
    const track = reader.locator("#track_reading");
    const markers = track.locator("span[role=button][data-index]");
    const preview = reader.getByRole("tooltip");
    for (const [width, height, index] of [[1100, 700, 1], [800, 640, 2]]) {
        await desktop.resize(reader, width, height);
        await expect(markers).toHaveCount(3);
        await expect(async () => {
            const rail = await box(track);
            // Footer padding reserves 8rem for history and 5rem for finishing the book.
            expectBox("Reading track", rail, { x: 128, y: height - 28, width: width - 208 + 2, height: 12 });
            const step = (rail.width - 2) / 3;
            for (let i = 0; i < 3; i++) {
                expectBox(`Chapter ${i + 1}`, await box(markers.nth(i)), {
                    x: rail.x + 1 + i * step, y: rail.y, width: step, height: 12,
                });
            }
        }).toPass({ timeout: 10_000 });
        const marker = markers.nth(index);
        // Enter from the footer padding so React Aria sees a pointer move before the marker's pointerenter.
        await reader.mouse.move(width / 2, height - 8);
        // Avoid the centered preview arrow, which overlaps the track.
        const position = { x: 24, y: 6 };
        await marker.hover({ position });
        await expect(preview).toContainText(`[${index + 1} / 3]`);
        await expect(marker).toHaveAttribute("aria-describedby", await preview.getAttribute("id"));
        await expect(preview).toHaveAttribute("data-placement", "top");
        await expect(async () => {
            const [tip, target, arrow] = await Promise.all([
                box(preview), box(marker), box(preview.locator(".react-aria-OverlayArrow svg")),
            ]);
            expectPx("Preview bottom", tip.bottom, target.y);
            expectPx("Preview arrow center", arrow.centerX, target.centerX);
            expectPx("Preview arrow top", arrow.y, tip.bottom);
        }).toPass({ timeout: 10_000 });
        await marker.click({ position });
        await desktop.waitForChapter(`page${index}.xhtml`);
        await expect(marker).toContainClass("currentSpineItem");
        await reader.mouse.move(0, 0);
        await expect(preview).toBeHidden();
    }
    const markAsRead = reader.getByRole("button", { name: "Mark as read" });
    await expect(markAsRead).toBeVisible();
    const finish = await box(markAsRead);
    expectPx("Finish button right inset", 800 - finish.right, 30);
    expectPx("Finish button bottom inset", 640 - finish.bottom, 10);
    expect(finish.x).toBeGreaterThan((await box(track)).right);
});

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
