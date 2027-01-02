import { expect, type Locator } from "@playwright/test";
import { resolve } from "node:path";
import { openPreface } from "../accessibility/fixtures";
import { test } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

const sample = resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub");

async function checkTooltip(trigger: Locator, shortcut: string, placement: "top" | "bottom" | "left" | "right",
    edge?: "left" | "right") {
    const page = trigger.page();
    const tooltip = page.getByRole("tooltip");
    await trigger.hover();
    await expect(tooltip).toContainText(shortcut);
    await expect(tooltip).toHaveAttribute("data-placement", placement);
    await expect(tooltip).toBeInViewport({ ratio: 1 });
    await expect(trigger).toHaveAttribute("aria-describedby", await tooltip.getAttribute("id"));

    await expect(async () => {
        const [anchor, tip, arrow] = await Promise.all([
            box(trigger), box(tooltip), box(tooltip.locator(".react-aria-OverlayArrow path")),
        ]);
        // The 0.5em margin uses 90% of the 12px body font. Only half the 10px SVG is painted.
        const gap = 5.4;
        if (placement === "top" || placement === "bottom") {
            if (edge) {
                const inset = edge === "left" ? tip.x : await page.evaluate(() => innerWidth) - tip.right;
                expectPx(`${edge} viewport inset`, inset, 12);
            } else {
                expectPx("Tooltip center X", tip.centerX, anchor.centerX);
            }

            const above = placement === "top";
            expectPx("Vertical gap", above ? anchor.y - tip.bottom : tip.y - anchor.bottom, gap);
            expectBox("Vertical arrow", arrow, {
                x: anchor.centerX - 5, y: above ? tip.bottom : tip.y - 5, width: 10, height: 5,
            });
        } else {
            const left = placement === "left";
            expectPx("Tooltip center Y", tip.centerY, anchor.centerY);
            expectPx("Horizontal gap", left ? anchor.x - tip.right : tip.x - anchor.right, gap);
            expectBox("Horizontal arrow", arrow, {
                x: left ? tip.right : tip.x - 5, y: anchor.centerY - 5, width: 5, height: 10,
            });
        }
    }, `${shortcut} tooltip on the ${placement}`).toPass({ timeout: 10_000 });

    await page.mouse.move(0, 0);
    await expect(tooltip).toBeHidden();
}

test("library search shortcut points to the label above the input", { tag: "@layout" }, async ({ desktop }) => {
    const { library } = desktop;
    await desktop.importBook(sample);
    await expect(library.getByRole("main").getByText("Accessible EPUB 3", { exact: true }).first()).toBeVisible();
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    await desktop.resize(library, 940, 700);
    await checkTooltip(library.locator("#globalSearchLabel"), "Search Command", "top");
});

test("reader tooltips stay inside both toolbar edges and point to page controls", { tag: "@layout" }, async ({ desktop }) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    await desktop.resize(reader, 1100, 700);
    await checkTooltip(reader.getByRole("button", { name: /Close this reading window/ }), "Close Reader", "bottom", "left");
    await checkTooltip(reader.getByRole("button", { name: "Zen mode", exact: true }), "Toggle Zen mode", "bottom", "right");
    await checkTooltip(reader.getByRole("button", { name: "Go backward", exact: true }), "Go to Previous Page", "right");
    await checkTooltip(reader.getByRole("button", { name: "Go forward", exact: true }), "Go to Next Page", "left");
});
