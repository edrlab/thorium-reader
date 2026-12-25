import { expect, type Locator } from "@playwright/test";
import { expectContrast } from "./contrast";
import { applyTextSpacing, openPreface, test } from "./fixtures";

async function checkSection(container: Locator, role: "region" | "tabpanel", name: string) {
    const heading = container.getByRole("heading", { level: 1, includeHidden: true });
    await expect(heading).toHaveCount(1);
    await expect(heading).toHaveAccessibleName("Reader settings");
    const title = container.getByRole("heading", { level: 2, includeHidden: true });
    await expect(title).toHaveCount(1);
    await expect(title).toHaveAccessibleName(name);
    await expect(container.getByRole(role, { name, exact: true })).toBeVisible();
}

test("Reader settings identify the active section and preserve keyboard focus when docked", async ({ reader }) => {
    await applyTextSpacing(reader);
    const trigger = reader.getByRole("button", { name: "Reader settings", exact: true });
    await trigger.press("Enter");
    const dialog = reader.getByRole("dialog", { name: "Reader settings", exact: true });
    await dialog.getByRole("tab", { name: "Text", exact: true }).press("Enter");
    await checkSection(dialog, "tabpanel", "Text");
    for (const name of ["Display", "Advanced"]) {
        await reader.keyboard.press("ArrowDown");
        await expect(dialog.getByRole("tab", { name, exact: true })).toBeFocused();
        await checkSection(dialog, "tabpanel", name);
    }
    const reduceMotion = dialog.getByRole("checkbox", { name: "Reduce motion", exact: true });
    const initial = await reduceMotion.isChecked();
    await reduceMotion.press("Space");
    await expect(reduceMotion).toBeChecked({ checked: !initial });
    await expect(reduceMotion).toBeFocused();
    await expect(reduceMotion.locator("..").locator("span[aria-hidden]")).toHaveCSS("outline-style", "solid");
    await reader.keyboard.press("Tab");
    await expect(dialog.getByRole("checkbox", { name: "Disable popup footnotes" })).toBeFocused();
    await dialog.getByRole("button", { name: "Dock panel to the right" }).press("Enter");
    const dock = reader.getByRole("region", { name: "Reader settings", exact: true });
    await checkSection(dock, "region", "Advanced");
    const selector = dock.locator('[data-focus-id="reader-settings-nav"]');
    for (const name of ["Display", "Text"]) {
        await selector.press("Space");
        await reader.keyboard.press("ArrowUp");
        await reader.keyboard.press("Space");
        await expect(selector).toBeFocused();
        await checkSection(dock, "region", name);
    }
    await dock.getByRole("button", { name: "Close", exact: true }).press("Enter");
    await expect(dock).toBeHidden();
    await expect(trigger).toBeFocused();
});

test("Text settings expose the font tooltip, spacing toggle and live values with increased text spacing", async ({ reader }) => {
    await applyTextSpacing(reader);
    await reader.getByRole("button", { name: "Reader settings", exact: true }).press("Enter");
    await reader.getByRole("tab", { name: "Text", exact: true }).press("Enter");
    const panel = reader.getByRole("tabpanel", { name: "Text", exact: true });
    const toggle = panel.getByRole("switch", { name: "Deactivate text formatting" });
    if (await toggle.isChecked()) {
        await toggle.press("Space");
        await expect(toggle).not.toBeChecked();
    }
    const size = panel.getByRole("status", { name: "Font size" });
    const original = await size.innerText();
    const increase = panel.getByRole("button", { name: "Increase font size" });
    await increase.press("Space");
    await expect(size).not.toHaveText(original);
    await expect(increase).toBeFocused();
    await reader.keyboard.press("Tab");
    const font = panel.getByRole("combobox", { name: "Font", exact: true });
    await expect(font).toBeFocused();
    await expect(font.locator("..")).toHaveCSS("outline-style", "solid");
    await expectContrast(font.locator(".."), "outlineColor");
    await reader.keyboard.press("Tab");
    const info = panel.getByRole("button", { name: "Information", exact: true });
    await expect(info).toBeFocused();
    const tooltip = reader.getByRole("tooltip");
    await expect(tooltip).toBeVisible();
    await expect(info).toHaveAccessibleDescription(await tooltip.innerText());
    await reader.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await expect(info).toBeFocused();
    const custom = panel.getByRole("button", { name: "Custom spacing options" });
    await expect(custom).toHaveAttribute("aria-pressed", "false");
    await custom.press("Space");
    await expect(custom).toHaveAttribute("aria-pressed", "true");
    await expect(custom).toBeFocused();
    const spacing = panel.getByRole("region", { name: "Spacing", exact: true });
    await expect(spacing.getByRole("status")).toHaveCount(5);
    const value = spacing.getByRole("status", { name: "Letter spacing", exact: true });
    const start = await value.innerText();
    const step = spacing.getByRole("button", { name: "Increase Letter spacing" });
    await step.press("Space");
    await expect(value).not.toHaveText(start);
    await expect(step).toBeFocused();
    const rows = panel.locator(".range_size_container");
    await expect(rows).toHaveCount(7);
    await expect.poll(() => rows.evaluateAll(elements => elements.every(element =>
        element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1))).toBe(true);
    await custom.press("Space");
    await expect(spacing.getByRole("radiogroup", { name: "Spacing", exact: true })).toBeVisible();
    await expect(custom).toBeFocused();
});

test("Reader popovers have names and share one visibility setting for bookmarks and annotations", async ({ app, reader }) => {
    await openPreface(reader, app);
    const tts = reader.getByRole("button", { name: "TTS options", exact: true });
    await expect(tts).toHaveAttribute("aria-haspopup", "dialog");
    await tts.press("Space");
    const options = reader.getByRole("dialog", { name: "TTS options", exact: true });
    const rate = options.getByRole("combobox", { name: "TTS playback rate" });
    await expect.poll(() => options.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await rate.press("ArrowDown");
    await expect(rate).toHaveAttribute("aria-expanded", "true");
    await reader.keyboard.press("Escape");
    await expect(rate).toHaveAttribute("aria-expanded", "false");
    await expect(rate).toBeFocused();
    await reader.keyboard.press("Escape");
    await expect(options).toBeHidden();
    await expect(tts).toBeFocused();

    await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
    const label = "Do not display — Bookmarks / Annotations";
    for (const [section, name] of [["Bookmarks", label], ["Annotations", "Annotation Options"]]) {
        await reader.getByRole("tab", { name: section, exact: true }).press("Enter");
        const trigger = reader.getByRole("tabpanel", { name: section }).getByRole("button", { name, exact: true });
        await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
        await trigger.press("Space");
        const dialog = reader.getByRole("dialog", { name, exact: true });
        const hide = dialog.getByRole("checkbox", { name: label, exact: true });
        if (section === "Annotations") {
            const names = ["Instant mode (auto create after select)", "Quick create (skip editor)", "Display in margins"];
            await expect(dialog.getByRole("checkbox")).toHaveCount(names.length + 1);
            for (const option of names) {
                const checkbox = dialog.getByRole("checkbox", { name: option, exact: true });
                await expect(checkbox).toBeFocused();
                await expect(checkbox).toHaveCSS("outline-style", "solid");
                await expectContrast(checkbox, "outlineColor");
                await reader.keyboard.press("Tab");
            }
        }
        await expect(hide).toBeFocused();
        await expect(hide).toBeChecked({ checked: section === "Annotations" });
        await reader.keyboard.press("Space");
        await expect(hide).toBeChecked({ checked: section === "Bookmarks" });
        await expect(hide).toBeFocused();
        await reader.keyboard.press("Escape");
        await expect(trigger).toBeFocused();
    }
});
