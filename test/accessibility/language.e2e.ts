import { expect } from "@playwright/test";
import { applyTextSpacing, setAppZoom, test } from "./fixtures";

test("Arabic application controls reflow and keep the English publication direction at high contrast", async ({ app, reader, library }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await library.getByRole("button", { name: "Application Settings" }).press("Enter");
    await library.getByRole("combobox", { name: "Language", exact: true }).fill("Arabic");
    await library.getByRole("option", { name: /Arabic/ }).click();
    const html = library.locator("html");
    await expect(html).toHaveAttribute("lang", "ar");
    await expect(html).toHaveAttribute("dir", "rtl");
    await library.keyboard.press("Escape");
    const book = library.getByRole("button", { name: "Accessible EPUB 3 Matt Garrish", exact: true }).first();
    await expect(book).toBeVisible();
    await applyTextSpacing(library);
    for (const zoom of [2, 4] as const) {
        await setAppZoom(app, library, zoom);
        await library.emulateMedia({ colorScheme: "dark", forcedColors: zoom === 4 ? "active" : "none" });
        await expect.poll(() => library.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(zoom === 4);
        await library.keyboard.press("Control+t");
        const nav = library.getByRole("navigation", { name: "قائمة رف الكتب" });
        await expect(nav).toBeFocused();
        await library.keyboard.press("Tab");
        const first = nav.getByRole("button").first();
        await expect(first).toBeFocused();
        await expect(first).toBeInViewport();
        await expect(first).toHaveCSS("outline-style", "solid");
        await expect.poll(() => html.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await book.focus();
        await expect(book).toBeInViewport();
        const title = book.getByText("Accessible EPUB 3", { exact: true }).last();
        await expect(title).toHaveAttribute("lang", /^en/);
        await expect(title).toHaveCSS("direction", "ltr");
    }
    const [opened] = await Promise.all([app.waitForEvent("window"), book.press("Enter")]);
    await expect(opened.locator("html")).toHaveAttribute("lang", "ar");
    await expect(opened.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(opened.getByRole("group", { name: "Accessible EPUB 3" })).toBeVisible();
    await expect(opened.locator("webview").first()).toBeVisible();

    // At 400% the theme choices can wrap to one radio per row.
    await setAppZoom(app, opened, 2);
    await opened.getByRole("button", { name: "إعدادات القارئ", exact: true }).press("Enter");
    await opened.getByRole("tab", { name: "العرض", exact: true }).press("Enter");
    const themes = opened.getByRole("radiogroup", { name: "النسق" });
    const neutral = themes.getByRole("radio", { name: "محايد" });
    const sepia = themes.getByRole("radio", { name: "سيبيا" });
    await neutral.press("Space");
    await expect(neutral).toBeChecked();
    const first = await themes.locator("label").filter({ hasText: "محايد" }).boundingBox();
    const second = await themes.locator("label").filter({ hasText: "سيبيا" }).boundingBox();
    expect(second.y).toBeCloseTo(first.y);
    expect(second.x + second.width).toBeLessThanOrEqual(first.x);
    await neutral.press("ArrowLeft");
    await expect(sepia).toBeFocused();
    await expect(sepia).toBeChecked();
    await opened.keyboard.press("ArrowRight");
    await expect(neutral).toBeFocused();
    await expect(neutral).toBeChecked();
});
