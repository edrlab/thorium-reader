import { expect } from "@playwright/test";
import { test } from "./fixtures";

for (const zoom of [1, 2, 4] as const) {
    const location = zoom === 1 ? "the dialog" : `the docked panel at ${zoom * 100}% zoom`;
    test(`the text formatting switch keeps focus through repeated keyboard toggles in ${location}`, async ({ app, reader }) => {
        await expect(reader.locator("webview").first()).toBeVisible();
        if (zoom !== 1) {
            const win = await app.browserWindow(reader);
            await win.evaluate((window, factor) => {
                window.setContentSize(1280, 800);
                window.webContents.setZoomFactor(factor);
            }, zoom);
            await expect.poll(() => reader.evaluate(() => window.innerWidth)).toBe(1280 / zoom);
        }

        await reader.getByRole("button", { name: "Reader settings" }).press("Enter");
        await reader.getByRole("tab", { name: "Text", exact: true }).press("Enter");
        if (zoom !== 1) {
            await reader.getByRole("button", { name: "Dock panel to the right" }).press("Enter");
        }

        const panel = reader.getByRole("dialog", { name: "Reader settings" });
        if (zoom !== 1) {
            await expect(panel).toHaveClass(/popover_dialog_reader/);
        }
        const toggle = panel.getByRole("switch", { name: "Deactivate text formatting" });
        await toggle.focus();
        const initial = await toggle.isChecked();
        for (const checked of [!initial, initial]) {
            await reader.keyboard.press("Space");
            await expect(toggle).toBeChecked({ checked });
            await expect(toggle).toBeFocused();
        }
    });
}
