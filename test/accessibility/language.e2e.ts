import { expect } from "@playwright/test";
import { applyTextSpacing, setAppZoom, test } from "./fixtures";

test("Arabic application controls reflow and keep the English publication direction at high contrast", async ({ app, reader, library }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await library.getByRole("button", { name: "Application Settings" }).press("Enter");
    await library.getByRole("combobox", { name: "Language", exact: true }).fill("Arabic");
    const arabic = library.getByRole("option", { name: /Arabic/ });
    await expect(arabic.locator("bdi[lang=ar]")).toHaveText("عَرَبِيّ");
    await expect(arabic.locator("bdi[lang=en]")).toHaveText("(Arabic)");
    await arabic.click();
    const html = library.locator("html");
    await expect(html).toHaveAttribute("lang", "ar");
    await expect(html).toHaveAttribute("dir", "rtl");
    await library.keyboard.press("Escape");
    const book = library.getByRole("button", { name: "Accessible EPUB 3 Matt Garrish", exact: true }).first();
    await expect(book).toBeVisible();
    await expect(book.locator("bdi", { hasText: "Matt Garrish" })).toHaveAttribute("lang", /^en/);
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
    const guestLanguage = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .find(wc => wc.getType() === "webview" && !wc.isLoading() && wc.getURL().includes(".xhtml"))
        ?.executeJavaScript("[document.documentElement.lang, getComputedStyle(document.documentElement).direction]"));
    await expect.poll(guestLanguage).toEqual(["en", "ltr"]);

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
    await opened.keyboard.press("Escape");

    await library.bringToFront();
    await setAppZoom(app, library, 1);
    await library.getByRole("button", { name: "إعدادات التطبيق" }).press("Enter");
    await library.getByRole("combobox", { name: "اللغة", exact: true }).fill("English");
    await library.getByRole("option", { name: "English", exact: true }).click();
    for (const page of [library, opened]) {
        await expect(page.locator("html")).toHaveAttribute("lang", "en");
        await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    }
    await expect(opened.getByRole("button", { name: "Reader settings", exact: true })).toBeVisible();
    await expect.poll(guestLanguage).toEqual(["en", "ltr"]);
    await library.keyboard.press("Escape");
    await expect(library.getByRole("button", { name: "Application Settings" })).toBeVisible();
    await expect(book).toBeVisible();
});
