import { expect, type Locator, type Page } from "@playwright/test";
import { accessibilityTree, expectRenderedIcons } from "./accessibilityTree";
import { scan } from "./axe";
import { applyTextSpacing, enableScreenReader, setAppZoom, test } from "./fixtures";

async function expectReadable(control: Locator) {
    await expect(control).toBeInViewport({ ratio: 0.9 });
    await expect.poll(() => control.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

async function expectStatus(page: Page, message: string) {
    const nodes = await accessibilityTree(page);
    let node = nodes.find(n => n.role?.value === "StaticText" && n.name?.value === message);
    while (node && node.role?.value !== "status") {
        const parent = node.parentId;
        node = nodes.find(n => n.nodeId === parent);
    }
    expect(node?.properties?.find(p => p.name === "live")?.value.value).toBe("polite");
    expect(node?.properties?.find(p => p.name === "atomic")?.value.value).toBe(true);
}

test("the accessibility tree keeps the shortcut separate from its command across edits", async ({ reader, library, app }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await library.getByRole("button", { name: "Application Settings" }).press("Enter");
    await library.getByRole("tab", { name: "Keyboard shortcuts" }).press("Enter");
    const command = "Deep Focus on Main Content";
    await library.getByPlaceholder("Type to search a shortcut").fill(command);
    const panel = library.getByRole("tabpanel", { name: "Keyboard shortcuts" });
    const edit = panel.getByRole("button", { name: `Edit (${command})`, exact: true });
    await expect(edit).toBeVisible();
    await expectRenderedIcons(library);
    await scan(library, app, "Shortcut search", "dialog");
    for (const key of ["F10", "F8"]) {
        const buttons = (await accessibilityTree(library)).filter(n => n.role?.value === "button" &&
            n.name?.value === `Edit (${command})`);
        expect(buttons).toHaveLength(1);
        expect(buttons[0].description?.value.replace(/\s+/g, " ")).toBe("SHIFT CTRL " + key);
        if (key === "F10") {
            await edit.press("Enter");
            const select = panel.getByRole("combobox", { name: `Select a key (${command})` });
            await expect(select).toHaveValue("F10");
            await expect(panel.getByRole("textbox", { name: `Press a key combination (${command})` })).toBeVisible();
            await select.selectOption("F8");
            await scan(library, app, "Editing a shortcut", "dialog");
            await panel.getByRole("button", { name: /^Save .*Deep Focus on Main Content/ }).press("Enter");
            await expect(edit).toBeFocused();
            await expect(edit).toHaveAccessibleDescription("SHIFT CTRL F8");
        }
    }
    await edit.press("Enter");
    const capture = panel.getByRole("textbox", { name: `Press a key combination (${command})` });
    const status = panel.getByRole("listitem").getByRole("status");
    await expect(status).toBeEmpty();
    await capture.press("F7");
    const conflict = "This shortcut is also assigned to Toggle caret browsing.";
    await expect(status).toHaveText("F7 " + conflict);
    await expectStatus(library, conflict);
    await expect(capture).toBeFocused();
    const save = panel.getByRole("button", { name: /^Save .*Deep Focus on Main Content/ });
    await expect(save).toHaveAccessibleDescription(conflict);
    await expect(edit).toBeHidden();
    await capture.press("F8");
    await expect(status).toHaveText("F8");
    await expect(save).not.toHaveAttribute("aria-describedby");
    await panel.getByRole("button", { name: /^Cancel .*Deep Focus on Main Content/ }).press("Enter");
    await expect(edit).toBeFocused();
    await expect(edit).toHaveAccessibleDescription("SHIFT CTRL F8");
});

test("shortcut help stays available on focus and hover and Escape dismisses only the explanation", async ({ reader, library, app }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await setAppZoom(app, library, 1);
    await library.getByRole("button", { name: "Application Settings" }).click();
    await library.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    const search = library.getByPlaceholder("Type to search a shortcut");
    const panel = library.getByRole("tabpanel", { name: "Keyboard shortcuts" });
    const status = panel.getByRole("status");
    await expect(status).toHaveCount(1);
    await search.fill("absent-command-4244");
    await expect(status).toHaveText("No shortcut found with this label");
    await expectStatus(library, "No shortcut found with this label");
    await expect(search).toBeFocused();
    await search.fill("caret browsing");
    await expect(status).toBeEmpty();
    await expect(library.getByRole("button", { name: /Edit .*Toggle caret browsing/i })).toHaveAccessibleDescription("F7");
    await expect(library.locator("svg metadata > *")).toHaveCount(0);
    const help = panel.getByRole("button", { name: "More information (Toggle caret browsing)", exact: true });
    const tooltip = library.locator(".tooltipKeyboardShortcut_p");
    // Move into the trigger from outside it so React Aria sees a pointer interaction.
    await help.scrollIntoViewIfNeeded();
    await search.hover();
    const box = await help.boundingBox();
    await library.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
    await expect.poll(() => help.evaluate(el => el.matches(":hover"))).toBe(true);
    await expect(tooltip).toBeVisible();
    await expect(help).toHaveAccessibleDescription(await tooltip.innerText());
    await library.keyboard.press("Escape");
    await expect(tooltip).toBeHidden();
    await expect(panel).toBeVisible();

    await search.fill("Go to Previous Chapter");
    await applyTextSpacing(library);
    for (const zoom of [2, 4] as const) {
        await setAppZoom(app, library, zoom);
        await panel.getByRole("button", { name: "Export to HTML" }).press("Tab");
        const info = panel.getByRole("button", { name: "More information (Go to Previous Chapter)", exact: true });
        await expect(info).toBeFocused();
        const explanation = panel.locator("#shortcut-description-NavigatePreviousChapter");
        await expect(explanation).toBeVisible();
        await explanation.scrollIntoViewIfNeeded();
        await expect(explanation).toBeInViewport();
        await expect(info).toHaveAccessibleDescription(await explanation.innerText());
        await expect.poll(() => explanation.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await library.keyboard.press("Escape");
        await expect(explanation).toBeHidden();
        await expect(info).toBeFocused();
        await expect(info).toHaveAccessibleDescription(/navigate to the previous document/);
    }
});

test("checking storage twice updates the same recovery status and keeps keyboard focus", { tag: "@screen-reader" }, async ({ reader, library, app }) => {
    if (process.env.THORIUM_TEST_SCREEN_READER === "1") {
        await enableScreenReader(app, library, reader);
    }
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await setAppZoom(app, library, 4);
    await library.getByRole("button", { name: "Application Settings" }).press("Enter");
    const storage = library.getByRole("tab", { name: "Storage" });
    await storage.press("Enter");
    await expect(storage).toBeFocused();
    const panel = library.getByRole("tabpanel", { name: "Storage" });
    const status = panel.getByRole("status");
    await expect(status).toBeEmpty();
    const check = panel.getByRole("button", { name: /^Check / });
    for (let i = 0; i < 6; i++) {
        await library.keyboard.press("Tab");
        if (await check.evaluate(node => node === document.activeElement)) break;
    }
    await expect(check).toBeFocused();
    for (const key of ["Enter", "Space"]) {
        if (key === "Space") {
            for (const zoom of [1, 4] as const) {
                await setAppZoom(app, library, zoom);
                await expect(check).toBeFocused();
                await expectReadable(check);
            }
            // A resized panel can leave the focused control outside its scroll area.
            await storage.evaluate(tab => tab.scrollIntoView({ block: "start" }));
            await expect(check).not.toBeInViewport();
            await expect(check).toBeFocused();
        }
        await library.keyboard.press(key);
        await expect(status).toHaveText("No recoverable publications were found.");
        await expectStatus(library, "No recoverable publications were found.");
        await expect(check).toHaveAccessibleName("Check again");
        await expect(check).toBeFocused();
        await expectReadable(check);
    }
});

test("grid filters and sorting stay reachable and restore focus at 200% and 400%", async ({ reader, library, app }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
    const main = library.getByRole("main");
    await main.getByRole("button", { name: "Grid", exact: true }).press("Enter");
    await applyTextSpacing(library);
    const filters = main.getByRole("button", { name: "Add filters" });
    const dialog = library.getByRole("dialog", { name: "Add filters" });
    const format = dialog.getByRole("combobox", { name: "Filter by Format" });
    const book = main.getByRole("button", { name: /Menu.*Accessible EPUB 3/ });
    for (const zoom of [2, 4] as const) {
        await setAppZoom(app, library, zoom);
        await expect(filters).toHaveAttribute("aria-haspopup", "dialog");
        await filters.press("Enter");
        await expect(format).toBeFocused();
        await expectReadable(format);
        if (zoom === 2) await scan(library, app, "Publication filters", "dialog");
        await format.press("ArrowDown");
        await expect(library.getByRole("listbox")).toBeVisible();
        await library.keyboard.press("Escape");
        await expect(library.getByRole("listbox")).toBeHidden();
        await expect(format).toBeFocused();
        await format.press("ArrowDown");
        await library.keyboard.press("ArrowDown");
        await library.keyboard.press("ArrowDown");
        await library.keyboard.press("Enter");
        await expect(format).toHaveValue("PDF");
        for (const name of ["Language", "Progression", "Tags"]) {
            await library.keyboard.press("Tab");
            const field = dialog.getByRole("combobox", { name: "Filter by " + name });
            await expect(field).toBeFocused();
            await expectReadable(field);
            if (name === "Language") {
                await field.press("ArrowDown");
                await library.keyboard.press("Enter");
                await expect(field).toHaveValue("EN");
            }
        }
        await library.keyboard.press("Escape");
        await expect(filters).toBeFocused();
        await expect(book).toHaveCount(0);
        await main.getByRole("button", { name: "Remove filter (Format: PDF)" }).press("Enter");
        const language = main.getByRole("button", { name: "Remove filter (Language: EN)" });
        await expect(language).toBeFocused();
        await expect(book).toBeVisible();
        await language.press("Space");
        await expect(main.getByRole("searchbox")).toBeFocused();
        const sorting = main.getByRole("button", { name: "Add sorting" });
        await sorting.press("Space");
        const sort = library.getByRole("dialog", { name: "Add sorting" });
        const title = sort.getByRole("button", { name: /^Title/ });
        await expect(title).toBeFocused();
        if (zoom === 2) await scan(library, app, "Publication sorting", "dialog");
        for (const state of ["Title (ascending)", "Title (descending)", "Title"]) {
            await library.keyboard.press("Space");
            await expect(title).toHaveAccessibleName(state);
            await expect(title).toBeFocused();
        }
        for (const name of ["Author", "Language", "Reading State"]) {
            await library.keyboard.press("Tab");
            const option = sort.getByRole("button", { name });
            await expect(option).toBeFocused();
            await expectReadable(option);
        }
        await library.keyboard.press("Escape");
        await expect(sorting).toBeFocused();
    }
});
