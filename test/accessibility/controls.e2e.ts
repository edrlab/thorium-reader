import { expect } from "@playwright/test";
import { enableScreenReader, selectPreface, test } from "./fixtures";

for (const activation of ["Enter", "Space", "cover"]) {
    test("the library table opens the publication using " + activation, { tag: "@screen-reader" }, async ({ app, library, reader }) => {
        const viaCover = activation === "cover";
        if (process.env.THORIUM_TEST_SCREEN_READER === "1") {
            await enableScreenReader(app, library, reader);
        }
        await reader.getByRole("button", { name: /Close this reading window/ }).click();
        await library.bringToFront();
        await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
        await library.getByRole("button", { name: "Table", exact: true }).press("Enter");

        const table = library.getByRole("table", { name: "All publications" });
        const row = table.getByRole("row").filter({ hasText: "Accessible EPUB 3" });
        const title = row.getByRole("button", { name: "Accessible EPUB 3", exact: true });
        const cover = row.getByRole("img", { name: "Accessible EPUB 3 (cover image)", exact: true });
        if (!viaCover) {
            await title.focus();
            await library.keyboard.press("Shift+Tab");
            await expect(row.locator(":focus")).toHaveCount(0);
            await library.keyboard.press("Tab");
            await expect(title).toBeFocused();
        }
        await expect(cover).toBeVisible();

        const [opened] = await Promise.all([
            app.waitForEvent("window"),
            viaCover ? cover.click() : library.keyboard.press(activation),
        ]);
        await expect(opened).toHaveTitle(/Accessible EPUB 3/);
        await expect(opened.locator("webview").first()).toBeVisible();
    });
}

test("the keyboard shortcut editor has a labeled key selector and capture field", async ({ library, reader }) => {
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await expect(library.getByRole("navigation").getByRole("heading", { name: "All publications" })).toHaveCount(0);
    await library.getByRole("button", { name: "Application Settings" }).click();
    await library.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    const tooltips = library.getByRole("checkbox", { name: "Disable keyboard shortcuts tooltips" });
    const initial = await tooltips.isChecked();
    await tooltips.press("Space");
    await expect(tooltips).toBeChecked({ checked: !initial });
    await expect(tooltips).toBeFocused();
    await library.getByRole("button", { name: /Edit .*Toggle caret browsing/i }).press("Enter");
    await expect(library.getByRole("combobox", { name: /Select a key/ })).toBeVisible();
    await expect(library.getByRole("textbox", { name: /Press a key combination/ })).toBeVisible();
});

test("the bookmark colour group is named and keeps the keyboard selection when reopened", async ({ reader, app }) => {
    const { selection } = await selectPreface(reader, app);
    await reader.keyboard.press("Alt+Shift+b");
    const editor = reader.getByRole("dialog", { name: "Bookmark", exact: true });
    const note = "Opening bookmark";
    await editor.getByRole("textbox", { name: "Bookmark note" }).fill(note);
    const colour = { name: "Color", exact: true };
    await expect(editor.getByRole("heading", colour)).toBeVisible();
    const group = editor.getByRole("radiogroup");
    await expect(group).toHaveAccessibleName(colour.name);
    const yellow = group.getByRole("radio", { name: "Yellow", exact: true });
    const green = group.getByRole("radio", { name: "Green", exact: true });
    await expect(yellow).toBeChecked();
    await yellow.press("ArrowRight");
    await expect(green).toBeFocused();
    await expect(green).toBeChecked();
    await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect.poll(selection).toMatchObject({ focused: true });

    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    await reader.getByRole("tab", { name: "Bookmarks", exact: true }).click();
    const panel = reader.getByRole("tabpanel", { name: "Bookmarks" });
    await panel.locator("ol > li").filter({ hasText: note }).getByRole("button", { name: "Edit", exact: true }).press("Enter");
    await expect(panel.getByRole("textbox", { name: "Bookmark note" })).toHaveValue(note);
    await expect(panel.getByRole("radiogroup", colour).getByRole("radio", { name: "Green", exact: true })).toBeChecked();
});

test("Navigation has a single heading and the TTS highlight groups have distinct names", async ({ reader }) => {
    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    const dialog = reader.getByRole("dialog", { name: "Navigation" });
    await expect(dialog.getByRole("heading", { name: "Navigation", exact: true })).toHaveCount(1);
    await expect(reader.getByRole("heading", { name: "Navigation", exact: true, includeHidden: true })).toHaveCount(1);
    await reader.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const options = reader.getByRole("button", { name: "TTS options" });
    await options.press("Enter");
    const colours = ["None", "Dark Yellow", "Dark Orange", "Red", "Orange", "Yellow", "Green", "Cyan", "Purple"];
    for (const [name, initial] of [["Main colour", "Dark Yellow"], ["Word colour", "Dark Orange"]]) {
        const group = reader.getByRole("radiogroup", { name, exact: true });
        await expect(group.getByRole("radio")).toHaveCount(colours.length);
        for (const colour of colours) {
            await expect(group.getByRole("radio", { name: colour, exact: true })).toBeEnabled();
        }
        const selected = group.getByRole("radio", { name: initial, exact: true });
        await expect(selected).toBeChecked();
        await selected.press("ArrowRight");
        const next = group.getByRole("radio", { name: colours[colours.indexOf(initial) + 1], exact: true });
        await expect(next).toBeFocused();
        await expect(next).toBeChecked();
        await expect(group.getByRole("radio", { checked: true })).toHaveCount(1);
    }
    const preview = reader.locator("details:has(summary)").filter({ hasText: /preview/i });
    await expect(preview).not.toHaveAttribute("aria-hidden", "true");
    await preview.locator("summary").press("Space");
    await expect(preview).toHaveAttribute("open", "");
    await reader.keyboard.press("Escape");
    await expect(options).toBeFocused();
    await options.press("Space");
    await expect(reader.getByRole("radiogroup", { name: "Main colour" }).getByRole("radio", { name: "Dark Orange" })).toBeChecked();
    await expect(reader.getByRole("radiogroup", { name: "Word colour" }).getByRole("radio", { name: "Red", exact: true })).toBeChecked();
});
