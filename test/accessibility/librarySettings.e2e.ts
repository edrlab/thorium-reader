import { expect } from "@playwright/test";
import { expectContrast } from "./contrast";
import { expectRenderedIcons } from "./accessibilityTree";
import { scan } from "./axe";
import { applyTextSpacing, setAppZoom, test } from "./fixtures";

test("settings tabs, keyboard focus and hover help retain contrast in each theme", async ({ app, library, reader }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await setAppZoom(app, library, 1);
    await library.getByRole("button", { name: "Application Settings" }).press("Enter");
    const dialog = library.getByRole("dialog", { name: "Settings", exact: true });
    const general = dialog.getByRole("tab", { name: "General", exact: true });
    const shortcuts = dialog.getByRole("tab", { name: "Keyboard shortcuts" });
    const tooltip = library.locator(".tooltipKeyboardShortcut_p");
    const backgrounds = new Set<string>();
    for (const mode of ["light", "dark", "forced"] as const) {
        await library.emulateMedia({ colorScheme: mode === "dark" ? "dark" : "light", forcedColors: mode === "forced" ? "active" : "none" });
        await expect.poll(() => library.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(mode === "forced");
        await general.press("Enter");
        await expect(general).toHaveAttribute("aria-selected", "true");
        await expectContrast(general.locator("span"));
        await shortcuts.hover();
        await expectContrast(shortcuts.locator("span"));
        await library.mouse.move(0, 0);
        await general.press("ArrowDown");
        await expect(shortcuts).toBeFocused();
        await expect(shortcuts).toHaveAttribute("aria-selected", "true");
        await expect(shortcuts).toHaveCSS("outline-style", "solid");
        await expectContrast(shortcuts, "outlineColor");
        const search = dialog.getByPlaceholder("Type to search a shortcut");
        await search.fill("caret browsing");
        const help = dialog.getByRole("button", { name: "More information (Toggle caret browsing)" });
        await search.hover();
        await help.hover();
        await expect(tooltip).toBeVisible();
        await expectContrast(tooltip);
        if (mode !== "forced") backgrounds.add(await tooltip.evaluate(el => getComputedStyle(el).backgroundColor));
        await library.keyboard.press("Escape");
        await expect(tooltip).toBeHidden();
    }
    expect(backgrounds.size).toBe(2);
});

test("library settings keep headings and labelled controls inside each panel at zoom", async ({ app, library, reader }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    const trigger = library.getByRole("button", { name: "Application Settings" });
    await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    await trigger.press("Enter");
    const dialog = library.getByRole("dialog", { name: "Settings", exact: true });
    await expect(dialog.getByRole("heading", { level: 1 })).toHaveAccessibleName("Settings");
    const tabs = dialog.getByRole("tablist", { name: "Application Settings" });
    await expect(tabs.locator("svg:not([aria-hidden=true])")).toHaveCount(0);
    await applyTextSpacing(library);
    for (const zoom of [2, 4] as const) {
        await setAppZoom(app, library, zoom);
        for (const name of ["General", "Keyboard shortcuts", "Profiles", "Storage", "Advanced"]) {
            const tab = tabs.getByRole("tab", { name, exact: true });
            await tab.press("Enter");
            await expect(tab).toHaveAttribute("aria-selected", "true");
            const panel = dialog.getByRole("tabpanel", { name, exact: true });
            if (zoom === 2) {
                await expectRenderedIcons(library);
                await scan(library, app, name + " settings", "dialog");
            }
            await expect(dialog.getByRole("heading", { level: 2 })).toHaveCount(1);
            const heading = panel.getByRole("heading", { level: 2, name, exact: true });
            await heading.scrollIntoViewIfNeeded();
            await expect(heading).toBeInViewport({ ratio: 0.99 });
            await expect.configure({ soft: true }).poll(() => dialog.evaluate(element => {
                const selector = ".settings_container, .settings_content, [role=tabpanel], [role=tab], [role=tab] span, " +
                    ".settings_tab_title, .settings_tab, .section, .my_combobox_container";
                return Array.from(element.querySelectorAll(selector))
                    .filter(node => node.scrollWidth > node.clientWidth + 1)
                    .map(node => [node.className, node.textContent.slice(0, 40), node.scrollWidth, node.clientWidth]);
            }), { message: name + " at " + zoom * 100 + "%", timeout: 2000 }).toEqual([]);
            if (name === "General") {
                await expect(panel.getByRole("combobox", { name: "Language", exact: true })).toHaveValue("English");
            } else if (name === "Storage") {
                await expect(panel.getByRole("heading", { name: "External storage", level: 3 })).toBeVisible();
            } else if (name === "Advanced") {
                await expect(panel.getByRole("textbox", { name: "Name", exact: true })).toBeVisible();
                const type = panel.getByRole("radiogroup", { name: "Type:", exact: true });
                await expect(type.getByRole("radio", { name: "Organization" })).toHaveCount(1);
                await expect(type.getByRole("radio", { name: "Person" })).toHaveCount(1);
            }
        }
    }
    await library.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
});
