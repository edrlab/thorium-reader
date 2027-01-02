import { expect, type Locator } from "@playwright/test";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { saveDownload, test } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

async function toggleCheckbox(container: Locator, name: string | RegExp) {
    const checkbox = container.getByRole("checkbox", { name });
    const checked = await checkbox.isChecked();
    await checkbox.press("Space");
    await expect(checkbox).toBeChecked({ checked: !checked });
    return !checked;
}

test("settings switch from columns to stacked tabs at 125% and 150% zoom", { tag: "@layout" }, async ({ desktop }) => {
    const { library } = desktop;
    await desktop.resize(library, 870, 750);
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    const general = dialog.getByRole("tab", { name: "General", exact: true });
    await expect(general).toBeVisible();
    const win = await desktop.app.browserWindow(library);
    // Measure the zoomed document in CSS pixels. Native content bounds stay at 870 × 750.
    for (const zoom of [1.25, 1.5, 1]) {
        await win.evaluate((window, factor) => window.webContents.setZoomFactor(factor), zoom);
        await expect(async () => {
            const { width, height, frame, list, first, last, title } = await dialog.evaluate(el => {
                const rect = (selector: string) => el.querySelector(selector).getBoundingClientRect().toJSON();
                const tabs = el.querySelectorAll('[role="tab"]');
                return {
                    width: innerWidth, height: innerHeight, frame: el.getBoundingClientRect().toJSON(),
                    list: rect('[role="tablist"]'), first: tabs[0].getBoundingClientRect().toJSON(),
                    last: tabs[tabs.length - 1].getBoundingClientRect().toJSON(), title: rect(".settings_tab_title"),
                };
            });
            expectPx("Zoomed content width", width, 870 / zoom);
            expectPx("Zoomed content height", height, 750 / zoom);
            expectPx("Settings width", frame.width, Math.min(776, width - 32));
            expectPx("Settings horizontal center", frame.x + frame.width / 2, width / 2);
            expectPx("Settings vertical center", frame.y + frame.height / 2, height / 2);
            if (zoom === 1.5) {
                expectPx("Compact tab inset", first.x - list.x, 12);
                expectPx("Compact tab end", list.right - first.right, 12);
                expectPx("Space for close control", first.y - frame.y, 51);
                expectPx("Title below tabs", title.y - list.bottom, 16);
                expectPx("Title left edge", title.x, last.x);
            } else {
                expectPx("Sidebar tab inset", first.x - list.x, (list.width - 2) / 10);
                expectPx("Sidebar tab height", first.height, 32);
                // At fractional zoom Chromium snaps the two tab borders to device pixels.
                expectPx("Sidebar tab spacing", last.y - first.y, 4 * (first.height + 5));
                expectPx("Title beside tabs", title.x - frame.x, (frame.width - 2) * 0.33 + 26);
                expectPx("Title top", title.y - frame.y, 11);
            }
        }, `Settings at ${zoom * 100}% zoom`).toPass({ timeout: 10_000 });
    }
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
});

test("translated and right-to-left settings labels keep controls aligned", { tag: "@layout" }, async ({ desktop }) => {
    const { library } = desktop;
    await desktop.resize(library, 960, 720);
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    const general = dialog.getByRole("tab", { selected: true });
    await expect(general).toBeVisible();
    const initial = await box(general);
    for (const [language, input, close, direction] of [
        ["Français", "Choix de la langue", "Fermer", "ltr"],
        ["Arabic", "اللغة", "إغلاق", "rtl"],
        ["English", "Language", "Close", "ltr"],
    ]) {
        await dialog.getByRole("combobox").first().fill(language);
        await library.getByRole("option", { name: new RegExp(language) }).click();
        const choice = dialog.getByRole("combobox", { name: input, exact: true });
        await expect(choice).toHaveValue(new RegExp(language));
        await expect(general.locator("span")).toHaveAttribute("dir", direction);
        await expect(async () => {
            const [frame, tab, second, lang, theme, dismiss] = await Promise.all([
                box(dialog), box(general), box(dialog.getByRole("tab").nth(1)),
                box(choice), box(dialog.getByRole("combobox").nth(1)), box(dialog.getByRole("button", { name: close, exact: true })),
            ]);
            expectBox(language + " selected tab", tab, initial);
            expectBox(language + " shortcuts tab", second, { ...initial, y: initial.y + 37 });
            expectPx(language + " field left edges", theme.x, lang.x);
            expectPx(language + " field right edges", theme.right, lang.right);
            expect(lang.x).toBeGreaterThan(tab.right);
            expect(lang.right).toBeLessThan(frame.right);
            expectBox(language + " close", dismiss, { x: frame.right - 36, y: frame.y + 6, width: 30, height: 30 });
        }).toPass({ timeout: 10_000 });
    }
});

test("shortcut modifiers and edit actions stay aligned while the binding changes", { tag: "@layout" }, async ({ desktop }) => {
    const { library } = desktop;
    await desktop.resize(library, 960, 720);
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    await dialog.getByPlaceholder("Type to search a shortcut").fill("Search Command");
    const edit = dialog.getByRole("button", { name: /^Edit \(Search Command\)/ });
    await edit.click();
    // The checkbox inputs are offscreen. Their labels are the four visible modifier keys.
    const labels = dialog.locator('label[for^="idcheckbox_FocusSearch_"]');
    await expect(labels).toHaveCount(4);
    const modifiers = await labels.all();
    const select = dialog.locator("#keySelect");
    const cancel = dialog.getByRole("button", { name: /^Cancel \(Search Command\)/ });
    const save = dialog.getByRole("button", { name: /^Save \(Search Command\)/ });
    for (const key of ["F8", "F9"]) {
        await select.selectOption(key);
        await dialog.getByRole("checkbox", { name: "Shift", exact: true }).press("Space");
        await expect(async () => {
            const [choice, abort, apply, ...icons] = await Promise.all([box(select), box(cancel), box(save), ...modifiers.map(box)]);
            icons.forEach((icon, index) => {
                expectPx("Modifier center", icon.centerY, choice.centerY);
                expectPx("Modifier spacing", (icons[index + 1] ?? choice).x - icon.right, 5);
            });
            expectPx("Key selector width", choice.width, 100);
            expectPx("Action spacing", apply.x - abort.right, 10);
            expectPx("Action row", apply.centerY, abort.centerY);
            expect(abort.y).toBeGreaterThanOrEqual(choice.bottom);
        }).toPass({ timeout: 10_000 });
    }
    await cancel.click();
    await expect(edit).toBeFocused();
});

test("change application preferences and annotation settings and verify them after restart", async ({ desktop }, info) => {
    const { library } = desktop;
    await desktop.resize(library, 960, 720);
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    const theme = dialog.getByRole("combobox", { name: "Application Theme" });
    await theme.press("ArrowDown");
    await library.getByRole("option", { name: "Dark", exact: true }).click();
    await expect(theme).toHaveValue("Dark");
    await toggleCheckbox(dialog, "Enhance screen reader experience");
    await toggleCheckbox(dialog, "Enhance screen reader experience");
    await toggleCheckbox(dialog, /Minimize the library after/);
    await toggleCheckbox(dialog, /Keep the library in the background/);
    if (process.platform === "win32") {
        const tray = dialog.locator('[role="checkbox"][aria-label="Minimize the library to the system tray"]');
        const active = await tray.isChecked();
        await tray.press("Space");
        await expect(tray).toBeChecked({ checked: !active });
        await tray.press("Space");
        await expect(tray).toBeChecked({ checked: active });
    }
    const single = await toggleCheckbox(dialog, "Use one reader window per publication");
    await dialog.getByRole("tab", { name: "Profiles" }).click();
    await expect(dialog.getByRole("radio", { name: "Thorium vanilla" })).toBeChecked();

    await dialog.getByRole("tab", { name: "Advanced" }).click();
    await toggleCheckbox(dialog, /Activate the 'PNB'/);
    await toggleCheckbox(dialog, /Automatically remove expired/);
    await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Research library");
    await dialog.getByRole("radio", { name: "Person" }).press("Space");
    await toggleCheckbox(dialog, "Customize the HTML template");
    const template = dialog.getByRole("textbox", { name: /Notes export/ });
    await dialog.getByRole("button", { name: "Load default template" }).click();
    await expect(template).not.toHaveValue("");
    await template.fill("<p>My notes</p>");

    // Both text fields use debounced saves. Wait for the actual profile write before exiting.
    const config = (await readdir(info.outputPath("profile"))).find(name => /^config-data-json(-dev)?$/.test(name));
    if (!config) throw new Error("Missing test profile configuration");
    const patches = info.outputPath("profile", config, "state.patch.json");
    await expect(async () => {
        const saved = await readFile(patches, "utf8");
        expect(saved).toContain("Research library");
        expect(saved).toContain("<p>My notes</p>");
    }).toPass({ timeout: 12_000 });
    await library.keyboard.press("Escape");

    await desktop.restart();
    await desktop.library.getByRole("button", { name: "Application Settings" }).click();
    const reopened = desktop.library.getByRole("dialog");
    await expect(reopened.getByRole("combobox", { name: "Application Theme" })).toHaveValue("Dark");
    await expect(reopened.getByRole("checkbox", { name: "Use one reader window per publication" })).toBeChecked({ checked: single });
    await reopened.getByRole("tab", { name: "Advanced" }).click();
    await expect(reopened.getByRole("radio", { name: "Person" })).toBeChecked();
    await expect(reopened.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Research library");
    await expect(reopened.getByRole("textbox", { name: /Notes export/ })).toHaveValue("<p>My notes</p>");
    await reopened.getByRole("button", { name: "Load default template" }).click();
    await expect(reopened.getByRole("textbox", { name: /Notes export/ })).not.toHaveValue("<p>My notes</p>");
});

test("cancel, save, export and reset a keyboard shortcut, then change the interface language", async ({ desktop }, info) => {
    const { library } = desktop;
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    const search = dialog.getByPlaceholder("Type to search a shortcut");
    await search.fill("unknown-shortcut");
    await expect(dialog.getByText("No shortcut found with this label")).toBeVisible();
    await search.fill("Search Command");
    const edit = dialog.getByRole("button", { name: /^Edit \(Search Command\)/ });
    const original = await edit.getAttribute("aria-label");
    await edit.click();
    await dialog.getByRole("checkbox", { name: "Shift", exact: true }).press("Space");
    await dialog.getByRole("button", { name: /^Cancel \(Search Command\)/ }).click();
    await expect(edit).toHaveAttribute("aria-label", original!);
    await edit.click();
    for (const modifier of [/^Control$/, /^(Alt|Option)$/, /^(Meta|Command)$/]) {
        await toggleCheckbox(dialog, modifier);
    }
    await library.keyboard.press("Escape");
    await expect(edit).toBeFocused();
    await expect(edit).toHaveAttribute("aria-label", original!);
    await edit.click();
    await dialog.locator("select").selectOption("F8");
    await dialog.getByRole("button", { name: /^Save \(Search Command\)/ }).click();
    await expect(edit).toHaveAttribute("aria-label", /F8/);
    const file = info.outputPath("shortcuts.html");
    await saveDownload(desktop.app, library, file, () => dialog.getByRole("button", { name: "Export to HTML" }).click());
    const html = await readFile(file, "utf8");
    expect(html).toContain("Search Command");
    expect(html).toContain("F8");
    await toggleCheckbox(dialog, "Disable keyboard shortcuts tooltips");
    await dialog.getByRole("button", { name: "Keyboard shortcuts advanced menu" }).click();
    await library.getByRole("button", { name: "Reset (load defaults)" }).click();
    await library.keyboard.press("Escape");
    await expect(edit).toHaveAttribute("aria-label", original!);
    await dialog.getByRole("tab", { name: "General" }).click();
    const language = dialog.getByRole("combobox", { name: "Language", exact: true });
    await language.fill("Français");
    await library.getByRole("option", { name: /Français/ }).click();
    await expect(dialog.getByRole("combobox", { name: "Choix de la langue", exact: true })).toHaveValue(/Français/);
});

test("capture a new shortcut and use it to focus bookshelf search after restart", async ({ desktop }) => {
    const { library } = desktop;
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    await dialog.getByPlaceholder("Type to search a shortcut").fill("Search Command");
    const edit = dialog.getByRole("button", { name: /^Edit \(Search Command\)/ });
    await edit.click();
    await dialog.locator("input[size='1']").press("Control+F8");
    await expect(dialog.locator("select")).toHaveValue("F8");
    await dialog.getByRole("button", { name: /^Save \(Search Command\)/ }).click();
    await expect(edit).toHaveAttribute("aria-label", /F8/);
    await library.keyboard.press("Escape");
    await desktop.restart();
    const reopened = desktop.library;
    await reopened.getByRole("button", { name: "All publications", exact: true }).press("Space");
    const search = reopened.getByRole("searchbox", { name: "Search", exact: true });
    await expect(search).toBeVisible();
    await reopened.keyboard.press("Control+t");
    await expect(reopened.getByRole("heading", { name: "toolbar" })).toBeFocused();
    await reopened.keyboard.press("Control+F8");
    await expect(search).toBeFocused();
    // Text fields keep shortcuts for editing. Leave the field before toggling screen reader support.
    await search.press("Tab");
    await expect(search).not.toBeFocused();
    await reopened.keyboard.press("Control+Shift+F12");
    await expect(reopened.getByRole("alert").filter({ hasText: "Optimize for screen reader (Yes)" })).toBeVisible();
    await reopened.getByRole("button", { name: "Application Settings" }).click();
    await expect(reopened.getByRole("checkbox", { name: "Enhance screen reader experience" })).toBeChecked();
});

test("check recovery and change external storage without touching the user's folders", async ({ desktop }, info) => {
    const { library, app } = desktop;
    const folders = [info.outputPath("first"), info.outputPath("second")];
    for (const folder of folders) await mkdir(folder, { recursive: true });
    await app.evaluate(({ dialog, shell }, paths) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [paths.shift()!] });
        // Changing or removing a directory would otherwise open a system file manager.
        shell.openPath = async () => "";
    }, folders);

    await library.getByRole("button", { name: "Application Settings" }).click();
    const settings = library.getByRole("dialog");
    await settings.getByRole("tab", { name: "Storage" }).click();
    await settings.getByText(/Learn more about this feature/).click();
    await expect(settings.getByText(/Thorium does not automatically transfer/)).toBeVisible();
    await settings.getByRole("button", { name: "Check for recoverable publications" }).click();
    await expect(settings.getByText("No recoverable publications were found.")).toBeVisible();
    const add = settings.getByRole("button", { name: "Select an additional storage" });
    const confirm = library.getByRole("alertdialog");
    await add.click();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(add).toBeVisible();
    await add.click();
    await confirm.getByRole("button", { name: "Continue" }).click();
    await expect(settings.getByText(folders[0], { exact: true })).toBeVisible();
    await settings.getByRole("button", { name: "Update additional storage" }).click();
    await confirm.getByRole("button", { name: "Edit directory" }).click();
    await expect(settings.getByText(folders[1], { exact: true })).toBeVisible();
    const close = settings.getByRole("button", { name: "Close", exact: true });
    await close.click();
    await expect(settings).toBeHidden();
    const epub = resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub");
    await desktop.importBook(epub);
    const main = library.getByRole("main");
    await expect(main.getByText("Accessible EPUB 3", { exact: true }).first()).toBeVisible();
    await expect.poll(() => readdir(folders[1])).not.toEqual([]);
    await library.getByRole("button", { name: "Application Settings" }).click();
    await settings.getByRole("tab", { name: "Storage" }).click();
    await settings.getByRole("button", { name: "Remove additional storage" }).click();
    await confirm.getByRole("button", { name: "Remove directory" }).click();
    await expect(add).toBeVisible();
    await expect(settings.getByText(folders[1], { exact: true })).toHaveCount(0);
    await close.click();
    await expect(settings).toBeHidden();
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    await main.getByRole("button", { name: "Grid", exact: true }).click();
    const unavailable = main.getByRole("button", { name: /^Accessible EPUB 3/ });
    await unavailable.click();
    const missing = library.getByRole("alertdialog", { name: "Missing files" });
    await expect(missing).toContainText("Accessible EPUB 3");
    await expect(missing).toContainText("Re-import it");
    await missing.getByRole("button", { name: "Cancel" }).click();
    await expect(unavailable).toBeFocused();
    await test.step.skip("TODO #4320: Space opens the missing-files prompt exactly once", async () => {
        await library.keyboard.press("Space");
        await expect(missing).toContainText("Accessible EPUB 3");
        await library.keyboard.press("Escape");
        await expect(unavailable).toBeFocused();
    });
    await library.keyboard.press("Enter");
    await expect(missing).toContainText("Accessible EPUB 3");
    await library.keyboard.press("Escape");
    await expect(unavailable).toBeFocused();
    await desktop.importBook(epub);
    await expect(unavailable).toHaveCount(0);
    await expect(main.locator("tbody tr")).toHaveCount(1);
    await expect(main.getByText("Accessible EPUB 3", { exact: true })).toBeVisible();
});
