import { expect } from "@playwright/test";
import { applyTextSpacing, selectPreface, setAppZoom, test } from "./fixtures";

test("the library grid and table fit the main area at 400% zoom", async ({ library, reader, app }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
    await setAppZoom(app, library, 4);
    const main = library.getByRole("main");
    for (const name of ["Grid", "Table"]) {
        const view = library.getByRole("button", { name, exact: true });
        await view.press("Enter");
        await expect(view).toHaveAttribute("aria-pressed", "true");
        await expect(main.getByText("Accessible EPUB 3", { exact: true }).first()).toBeVisible();
        await expect.poll(() => main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
});

test("F7 enables keyboard text selection in the EPUB guest", async ({ reader, app }) => {
    const { enabled } = await selectPreface(reader, app);
    await reader.keyboard.press("Alt+Shift+a");
    const note = reader.getByRole("textbox", { name: "Annotation note" });
    await expect(note).toBeVisible();
    await reader.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(note).toBeHidden();
    await reader.getByRole("button", { name: "Navigation", exact: true }).focus();
    await reader.keyboard.press("F7");
    await expect.poll(enabled).toBe(false);
});

for (const zoom of [2, 4] as const) {
    test(`reader toolbar, search and settings reflow at ${zoom * 100}% zoom`, async ({ app, reader }) => {
        await expect(reader.locator("webview").first()).toBeVisible();
        await setAppZoom(app, reader, zoom);
        const viewport = reader.locator("#publication_viewport");
        await expect(viewport).toBeInViewport({ ratio: 0.9 });
        await expect.poll(() => viewport.evaluate(el => el.clientHeight)).toBeGreaterThan(30);
        const settings = reader.getByRole("button", { name: "Reader settings" });
        await expect(settings).toBeInViewport({ ratio: 0.98 });
        await expect(reader.getByRole("button", { name: "Zen mode", exact: true })).toBeInViewport({ ratio: 0.98 });

        await reader.getByRole("button", { name: "Search publication" }).press("Enter");
        const search = reader.getByRole("searchbox");
        await search.fill("Preface");
        await search.press("Enter");
        await expect(reader.getByRole("button", { name: /^\d+ match(?:es)?$/ })).toBeInViewport({ ratio: 0.98 });
        await expect(reader.locator(".searchActions button").last()).toBeInViewport({ ratio: 0.98 });
        for (const name of ["Go backward", "Go forward"]) {
            const arrow = reader.getByRole("button", { name, exact: true });
            await expect.poll(() => arrow.evaluate(el => {
                const { x, y, width, height } = el.getBoundingClientRect();
                return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
            })).toBe(true);
        }
        await search.press("Escape");
        await expect(search).toBeHidden();

        await applyTextSpacing(reader);
        await settings.press("Enter");
        const fits = () => reader.locator(".settings_container, .settings_content, .popover_dialog_reader")
            .evaluateAll(els => els.length > 0 && els.every(el => el.scrollWidth <= el.clientWidth + 1));
        for (const name of ["Display", "Advanced", "Text"]) {
            const tab = reader.getByRole("tab", { name, exact: true });
            await tab.press("Enter");
            await expect(tab).toHaveAttribute("aria-selected", "true");
            await expect.poll(fits).toBe(true);
        }
        await reader.getByRole("button", { name: "Dock panel to the right" }).press("Enter");
        const dock = reader.getByRole("region", { name: "Reader settings" });
        const toggle = dock.getByRole("switch", { name: "Deactivate text formatting" });
        await toggle.focus();
        await expect.poll(fits).toBe(true);
        await expect.poll(() => viewport.evaluate(el => el.clientWidth)).toBeGreaterThan(0);
        // React Aria visually hides the native input within the painted switch.
        await expect(dock.locator("label:has(#allow-custom)")).toBeInViewport({ ratio: 0.9 });
        await dock.getByRole("button", { name: "Close", exact: true }).press("Enter");
        await expect(dock).toBeHidden();
        await expect(viewport).toBeInViewport({ ratio: 0.9 });
    });
}
