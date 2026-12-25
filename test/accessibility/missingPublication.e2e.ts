import { expect } from "@playwright/test";
import { copyFile, mkdir } from "node:fs/promises";
import * as path from "node:path";
import { enableScreenReader, test } from "./fixtures";

test("table search, Enter and filter removal stay in sync in both accessibility modes", { tag: "@screen-reader" }, async ({ app, library, reader }) => {
    await library.bringToFront();
    await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
    await library.getByRole("button", { name: "Table", exact: true }).press("Enter");
    const table = library.getByRole("table", { name: "All publications" });
    await table.getByRole("checkbox", { name: "Add filters" }).press("Space");
    const header = table.getByRole("columnheader", { name: "Format", exact: true });
    const field = header.getByRole("searchbox", { name: "Search (Format)" });
    const submit = header.getByRole("button", { name: "Search (Format)" });
    const book = table.getByRole("rowheader", { name: "Accessible EPUB 3", exact: true });
    const readerOptimized = () => reader.evaluate(() =>
        (window as Window & { READIUM2?: { accessibilitySupportEnabled: boolean } }).READIUM2?.accessibilitySupportEnabled,
    );
    for (const enabled of [false, true]) {
        if (enabled) {
            const invite = library.getByRole("alert").filter({ hasText: "Optimize for screen reader" });
            if (process.env.THORIUM_TEST_SCREEN_READER !== "1") {
                // Simulate late detection only in the isolated process. General support alone is insufficient.
                await app.evaluate(({ app }) => {
                    app.getAccessibilitySupportFeatures = () => ["webContents"];
                    app.setAccessibilitySupportEnabled(true);
                    app.emit("accessibility-support-changed", {} as Electron.Event, true);
                });
                await expect(invite).toHaveCount(0);
                await app.evaluate(({ app }) => {
                    app.getAccessibilitySupportFeatures = () => ["webContents", "screenReader"];
                });
            }
            const yes = invite.getByRole("link", { name: "Yes", exact: true });
            await expect(yes).toBeVisible();
            await expect(submit).toHaveCount(0);
            await yes.press("Enter");
            await expect(yes).toBeHidden();
        }
        await expect.poll(readerOptimized).toBe(enabled);
        await expect(submit).toHaveCount(enabled ? 1 : 0);
        await field.fill(" PDF ");
        if (enabled) {
            await expect(book).toBeVisible();
            await field.press("Tab");
            await expect(submit).toBeFocused();
            await library.keyboard.press("Space");
            await expect(submit).toBeFocused();
        }
        const pdf = library.getByRole("button", { name: "Remove filter (Format: PDF)" });
        await expect(pdf).toBeVisible();
        await expect(book).toHaveCount(0);
        await field.fill("EPUB");
        await field.press("Enter");
        await expect(field).toBeFocused();
        await expect(pdf).toHaveCount(0);
        await expect(book).toBeVisible();
        await library.getByRole("button", { name: "Remove filter (Format: EPUB)" }).press("Enter");
        await expect(field).toHaveValue("");
        await expect(library.locator("#globalSearchInput")).toBeFocused();
    }
    const filters = table.getByRole("checkbox", { name: "Add filters" });
    await filters.focus();
    for (const enabled of [false, true]) {
        await library.keyboard.press("Control+Shift+F12");
        await expect(submit).toHaveCount(enabled ? 1 : 0);
        await expect.poll(readerOptimized).toBe(enabled);
        await expect(filters).toBeFocused();
    }
    if (process.platform === "win32" && process.env.THORIUM_TEST_SCREEN_READER !== "1") {
        // General accessibility stays on while a reader stops and restarts without a window or app event.
        for (const detected of [false, true]) {
            await app.evaluate(({ app }, present) => {
                app.getAccessibilitySupportFeatures = () => present ? ["screenReader", "webContents"] : ["webContents"];
            }, detected);
            await expect.poll(readerOptimized, { timeout: 12000 }).toBe(detected);
            await expect(submit).toHaveCount(detected ? 1 : 0);
            await expect(filters).toBeFocused();
        }
    }
});

test("a missing publication's title and cover open recovery and return focus to the title", { tag: "@screen-reader" }, async ({ app, library, reader }, info) => {
    if (process.env.THORIUM_TEST_SCREEN_READER === "1") {
        await enableScreenReader(app, library, reader);
    }
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();

    // Disconnect a temporary storage location to keep the catalog record and its original files.
    const storage = info.outputPath("external");
    const book = info.outputPath("moby.epub");
    await mkdir(storage);
    await copyFile(path.join(__dirname, "../customization/profile/thorium_university_press/publications/moby.epub"), book);
    await app.evaluate(({ dialog, shell }, directory) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
        shell.openPath = async () => "";
    }, storage);
    const settings = library.getByRole("button", { name: "Application Settings" });
    const dialog = library.getByRole("dialog", { name: "Settings", exact: true });
    const focusedSettings = dialog.and(library.locator(":focus-within"));
    const confirmation = library.getByRole("alertdialog");
    const tab = library.getByRole("tab", { name: "Storage" });
    const add = library.getByRole("button", { name: "Select an additional storage" });
    const remove = library.getByRole("button", { name: "Remove additional storage" });
    await settings.press("Enter");
    await tab.click();
    await add.press("Enter");
    await confirmation.getByRole("button", { name: "Continue" }).press("Enter");
    await expect(remove).toBeVisible();
    // The storage controls can update before the nested confirmation restores focus.
    await expect(confirmation).toBeHidden();
    await expect(focusedSettings).toBeVisible();
    await library.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(settings).toBeFocused();

    await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, book);
    await library.getByRole("main").getByRole("button", { name: "Import publication" }).press("Enter");
    await expect(library.getByRole("main").getByText("Moby-Dick", { exact: true }).first()).toBeVisible();
    await settings.press("Enter");
    await tab.click();
    await remove.press("Enter");
    await confirmation.getByRole("button", { name: "Remove directory" }).press("Enter");
    await expect(add).toBeVisible();
    await expect(confirmation).toBeHidden();
    await expect(focusedSettings).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).press("Enter");
    await expect(dialog).toBeHidden();
    await expect(settings).toBeFocused();
    await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
    await library.getByRole("button", { name: "Table", exact: true }).press("Enter");

    const table = library.getByRole("table", { name: "All publications", exact: true });
    for (const name of ["cover image", "Title", "Author", "Actions"]) {
        await expect(table.getByRole("columnheader", { name, exact: true })).toHaveCount(1);
    }
    const header = table.getByRole("columnheader", { name: "Title", exact: true });
    await header.getByRole("button", { name: "Title (unsorted)" }).press("Enter");
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    const columns = library.getByRole("button", { name: "Select columns to display" });
    const options = library.getByRole("dialog", { name: "Select columns to display" });
    const format = table.getByRole("columnheader", { name: "Format", exact: true });
    for (const visible of [false, true]) {
        await columns.press("Enter");
        await expect(options.getByRole("checkbox", { name: "Title", exact: true })).toHaveCount(0);
        await options.getByRole("checkbox", { name: "Format", exact: true }).press("Space");
        await library.keyboard.press("Escape");
        await expect(columns).toBeFocused();
        await expect(format).toHaveCount(visible ? 1 : 0);
        await expect(header).toHaveAttribute("aria-sort", "ascending");
        await expect(table.getByRole("rowheader")).toHaveCount(2);
    }
    await table.getByRole("checkbox", { name: "Add filters" }).press("Space");
    await expect(header.getByRole("searchbox", { name: "Search (Title)" })).toBeVisible();

    const rowHeader = table.getByRole("rowheader", { name: "Moby-Dick", exact: true });
    await expect(rowHeader).toHaveAttribute("scope", "row");
    const title = rowHeader.getByRole("button", { name: "Moby-Dick", exact: true });
    for (const element of [rowHeader, title]) {
        await expect(element).not.toHaveAttribute("lang", "und");
    }
    await expect(title).toHaveAccessibleDescription("Missing files");
    await expect(title).toHaveAttribute("aria-haspopup", "dialog");
    await expect(table.getByRole("button", { name: "Accessible EPUB 3", exact: true })).toHaveAccessibleDescription("Read");
    const cover = table.getByRole("img", { name: "Moby-Dick (cover image)", exact: true });
    const recovery = library.getByRole("alertdialog", { name: "Missing files", exact: true });
    for (const source of ["Enter", "Space", "cover"]) {
        if (source !== "cover") {
            await title.focus();
            await library.keyboard.press(source);
        } else {
            await header.getByRole("button").first().focus();
            await cover.locator("..").click();
        }
        await expect(recovery).toHaveAccessibleDescription(/Moby-Dick.*Re-import it, or go to Settings and then Storage/);
        await expect(recovery.getByRole("button", { name: "Cancel" })).toBeFocused();
        const restored = await library.evaluateHandle(() => {
            const targets: Element[] = [];
            const record = (e: FocusEvent) => targets.push(e.target as Element);
            document.addEventListener("focusin", record);
            return () => {
                document.removeEventListener("focusin", record);
                return targets.every(target => target === document.activeElement) && targets.length > 0;
            };
        });
        await library.keyboard.press(source === "Enter" ? "Escape" : "Enter");
        await expect(recovery).toBeHidden();
        await expect(title).toBeFocused();
        expect(await restored.evaluate(check => check())).toBe(true);
        await restored.dispose();
    }
});
