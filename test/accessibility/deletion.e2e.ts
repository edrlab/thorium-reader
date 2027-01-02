import { expect, type ElectronApplication, type Page, type TestInfo } from "@playwright/test";
import { copyFile } from "node:fs/promises";
import * as path from "node:path";
import { openPreface, test } from "./fixtures";

test.use({
    publicationPath: async ({ publicationPath }, use, info) => {
        const copy = info.outputPath("accessible.epub");
        await copyFile(publicationPath, copy);
        await use(copy);
    },
});

async function openLibrary(app: ElectronApplication, library: Page, reader: Page, info: TestInfo) {
    // Let the initial EPUB finish opening before tearing down its reader.
    await expect.poll(() => app.evaluate(({ webContents }) => webContents.getAllWebContents()
        .some(wc => wc.getType() === "webview" && wc.getURL().includes(".xhtml") && !wc.isLoading()))).toBe(true);
    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await expect.poll(() => reader.isClosed()).toBe(true);
    await library.bringToFront();
    const sibling = info.outputPath("moby.epub");
    await copyFile(path.join(__dirname, "../customization/profile/thorium_university_press/publications/moby.epub"), sibling);
    await app.evaluate(({ dialog }, file) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
    }, sibling);
    const main = library.getByRole("main");
    await main.getByRole("button", { name: "Import publication" }).press("Enter");
    await expect(main.getByText("Moby-Dick", { exact: true }).first()).toBeVisible();
    await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
    await main.getByRole("button", { name: "Grid", exact: true }).press("Enter");
    await expect(main.getByRole("button", { name: /Menu.*Moby-Dick/ })).toBeVisible();
}

for (const kind of ["Bookmark", "Annotation"]) {
    test(`${kind} loss warning describes only the affected book in both delete dialogs`, { tag: "@screen-reader" }, async ({ app, library, reader }, info) => {
        if (process.env.THORIUM_TEST_SCREEN_READER === "1") {
            await library.bringToFront();
            const invite = library.getByRole("alert").filter({ hasText: "Optimize for screen reader" });
            await invite.getByRole("link", { name: "Yes", exact: true }).press("Enter");
            await expect(invite).toBeHidden();
            await expect.poll(() => reader.evaluate(() =>
                (window as Window & { READIUM2?: { accessibilitySupportEnabled: boolean } }).READIUM2?.accessibilitySupportEnabled,
            )).toBe(true);
            await reader.bringToFront();
        }
        const guest = await openPreface(reader, app);
        if (kind === "Annotation") {
            // Prepare a quotation without depending on keyboard selection support in the reader.
            const selected = await reader.evaluateHandle(() => {
                let text: string | undefined;
                const view = document.querySelector("webview")!;
                const onLocation = (event: Event) => {
                    const { channel, args } = event as Event & Electron.IpcMessageEvent;
                    if (channel === "R2_EVENT_READING_LOCATION" && args[0]?.selectionInfo) {
                        text = args[0].selectionInfo.cleanText;
                        view.removeEventListener("ipc-message", onLocation);
                    }
                };
                view.addEventListener("ipc-message", onLocation);
                return () => text;
            });
            await app.evaluate(({ webContents }, id) => webContents.fromId(id)!.executeJavaScript(
                "getSelection().selectAllChildren(document.getElementById('preface_h'))"), guest);
            await expect.poll(() => selected.evaluate(read => read())).toBe("Preface");
            await selected.dispose();
        }
        await reader.keyboard.press(kind === "Bookmark" ? "Alt+Shift+b" : "Alt+Shift+a");
        const editor = reader.getByRole("dialog", { name: kind, exact: true });
        await editor.getByRole("textbox", { name: kind + " note" }).fill("Keep this note");
        await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect(editor).toBeHidden();
        await expect.poll(() => app.evaluate(({ webContents }, { id, group }) =>
            webContents.fromId(id)?.executeJavaScript(
                `document.querySelectorAll(".R2_CLASS_HIGHLIGHT_CONTAINER[data-group=${group}]").length`),
        { id: guest, group: kind.toLowerCase() })).toBe(1);
        await openLibrary(app, library, reader, info);

        const main = library.getByRole("main");
        const menu = main.getByRole("button", { name: /Menu.*Accessible EPUB 3/ });
        const alert = library.getByRole("alertdialog", { name: "Delete publication?" });
        const warning = /Warning: this publication has annotations and\/or bookmarks, they will be deleted too!/;
        const cancel = alert.getByRole("button", { name: "Cancel" });
        await menu.press("Enter");
        for (const details of [false, true]) {
            if (details) {
                await library.getByRole("button", { name: "About publication" }).press("Enter");
            }
            const source = library.getByRole("dialog", { name: details ? "About publication" : /Menu.*Accessible EPUB 3/ });
            const remove = source.getByRole("button", { name: "Delete", exact: true });
            await remove.press("Enter");
            await expect(alert.getByRole("button", { name: "Yes" })).toBeEnabled();
            await expect(alert).toHaveAccessibleDescription(/^Accessible EPUB 3 Warning: .*export the notes/);
            await expect(alert.getByRole("status")).toHaveCount(0);
            await expect(cancel).toBeFocused();
            await library.keyboard.press("Tab");
            const yes = alert.getByRole("button", { name: "Yes" });
            await expect(yes).toBeFocused();
            await expect(yes).not.toHaveAccessibleDescription(warning);
            await expect(alert).toHaveAccessibleDescription(warning);
            await library.keyboard.press("Shift+Tab");
            await expect(cancel).toBeFocused();
            await library.keyboard.press("Space");
            await expect(remove).toBeFocused();
        }
        await library.keyboard.press("Escape");
        await expect(library.getByRole("button", { name: "About publication" })).toBeFocused();
        await library.keyboard.press("Escape");
        await expect(menu).toBeFocused();
        await main.getByRole("button", { name: /Menu.*Moby-Dick/ }).press("Enter");
        await library.getByRole("dialog", { name: /Menu.*Moby-Dick/ }).getByRole("button", { name: "Delete", exact: true }).press("Enter");
        await expect(alert.getByRole("button", { name: "Yes" })).toBeEnabled();
        await expect(alert).toHaveAccessibleDescription("Moby-Dick");
        await expect(cancel).toBeFocused();

        await library.keyboard.press("Escape");
        await expect(library.getByRole("button", { name: "Delete", exact: true })).toBeFocused();
        await library.keyboard.press("Escape");
        const survivor = main.getByRole("button", { name: /Menu.*Moby-Dick/ });
        await expect(survivor).toBeFocused();
        await menu.press("Enter");
        if (kind === "Bookmark") {
            await library.getByRole("button", { name: "About publication" }).press("Enter");
        }
        const source = library.getByRole("dialog", { name: kind === "Bookmark" ? "About publication" : /Menu.*Accessible EPUB 3/ });
        await source.getByRole("button", { name: "Delete", exact: true }).press("Space");
        await expect(alert).toHaveAccessibleDescription(warning);
        await expect(cancel).toBeFocused();
        await library.keyboard.press("Tab");
        await expect(alert.getByRole("button", { name: "Yes" })).toBeFocused();
        await library.keyboard.press(kind === "Bookmark" ? "Enter" : "Space");
        await expect(alert).toBeHidden();
        await expect(main.getByText("Accessible EPUB 3", { exact: true })).toHaveCount(0);
        await expect(survivor).toBeFocused();
    });
}

test("a failed note check blocks deletion and reopening checks the same book again", async ({ app, library, reader }, info) => {
    await openLibrary(app, library, reader, info);
    const main = library.getByRole("main");
    const menu = main.getByRole("button", { name: /Menu.*Accessible EPUB 3/ });
    await menu.press("Enter");
    const remove = library.getByRole("dialog", { name: /Menu.*Accessible EPUB 3/ })
        .getByRole("button", { name: "Delete", exact: true });

    await library.evaluate(() => {
        const fetch = window.fetch;
        const failure = new Promise(resolve => document.addEventListener("fail-note-check", resolve, { once: true }));
        window.fetch = async (input, init) => {
            const url = new URL(input instanceof Request ? input.url : input.toString(), document.baseURI);
            if (url.pathname.startsWith("/publication-notes/") && url.searchParams.has("presence")) {
                window.fetch = fetch;
                await failure;
                return Response.json(false, { status: 500 });
            }
            return fetch.call(window, input, init);
        };
    });
    await remove.press("Enter");
    const alert = library.getByRole("alertdialog", { name: "Delete publication?" });
    const yes = alert.getByRole("button", { name: "Yes" });
    const cancel = alert.getByRole("button", { name: "Cancel" });
    await expect(remove).toBeFocused();
    await expect(remove).toHaveAttribute("aria-busy", "true");
    await expect(alert).toHaveCount(0);
    await library.evaluate(() => document.dispatchEvent(new Event("fail-note-check")));
    await expect(alert).toHaveAccessibleDescription("Accessible EPUB 3 Unable to delete this publication. Try again.");
    await expect(yes).toBeDisabled();
    await yes.evaluate((button: HTMLButtonElement) => button.click());
    await expect(cancel).toBeFocused();
    await library.keyboard.press("Escape");
    await expect(remove).toBeFocused();
    await library.keyboard.press("Enter");
    await expect(yes).toBeEnabled();
    await expect(alert).toHaveAccessibleDescription("Accessible EPUB 3");
    await expect(cancel).toBeFocused();
    await library.keyboard.press("Tab");
    await expect(yes).toBeFocused();
    // Simulate a first bookmark saved in another window while the confirmation remains open.
    await library.evaluate(() => {
        const fetch = window.fetch;
        window.fetch = async (input, init) => {
            const url = new URL(input instanceof Request ? input.url : input.toString(), document.baseURI);
            if (url.pathname.startsWith("/publication-notes/") && url.searchParams.has("presence")) {
                window.fetch = fetch;
                return Response.json(true);
            }
            return fetch.call(window, input, init);
        };
        window.dispatchEvent(new Event("focus"));
    });
    await expect(alert).toHaveAccessibleDescription(/^Accessible EPUB 3 Warning: this publication has/);
    await expect(cancel).toBeFocused();
    await library.keyboard.press("Enter");
    await expect(remove).toBeFocused();
});

test("pointer cancellation returns to publication details and confirming removes only that book", async ({ app, library, reader }, info) => {
    await openLibrary(app, library, reader, info);
    const main = library.getByRole("main");
    await main.getByRole("button", { name: /Menu.*Accessible EPUB 3/ }).click();
    await library.getByRole("button", { name: "About publication" }).click();
    const details = library.getByRole("dialog", { name: "About publication" });
    const remove = details.getByRole("button", { name: "Delete", exact: true });
    await remove.click();
    const alert = library.getByRole("alertdialog", { name: "Delete publication?" });
    await expect(alert.getByRole("button", { name: "Yes" })).toBeEnabled();
    await expect(alert).toHaveAccessibleDescription("Accessible EPUB 3");
    const cancel = alert.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeFocused();
    await cancel.click();
    await expect(remove).toBeFocused();
    await remove.click();
    await alert.getByRole("button", { name: "Yes" }).click();
    await expect(alert).toBeHidden();
    await expect(details).toBeHidden();
    await expect(main.getByRole("button", { name: /Menu.*Moby-Dick/ })).toBeFocused();
    await expect(main.getByText("Accessible EPUB 3", { exact: true })).toHaveCount(0);
});

test("keyboard cancellation leaves another book's confirmation independent for virtual activation", async ({ app, library, reader }, info) => {
    await openLibrary(app, library, reader, info);
    const main = library.getByRole("main");
    const first = main.getByRole("button", { name: /Menu.*Accessible EPUB 3/ });
    await first.press("Enter");
    const remove = library.getByRole("button", { name: "Delete", exact: true });
    await remove.press("Space");
    const alert = library.getByRole("alertdialog", { name: "Delete publication?" });
    const yes = alert.getByRole("button", { name: "Yes" });
    await expect(yes).toBeEnabled();
    await expect(alert).toHaveAccessibleDescription("Accessible EPUB 3");
    const cancel = alert.getByRole("button", { name: "Cancel" });
    await expect(cancel).toBeFocused();
    await library.keyboard.press("Tab");
    await expect(yes).toBeFocused();
    await library.keyboard.press("Shift+Tab");
    await expect(cancel).toBeFocused();
    await library.keyboard.press("Enter");
    await expect(remove).toBeFocused();
    await library.keyboard.press("Escape");
    await expect(first).toBeFocused();
    await main.getByRole("button", { name: /Menu.*Moby-Dick/ }).press("Enter");
    await remove.press("Enter");
    await expect(yes).toBeEnabled();
    await expect(alert).toHaveAccessibleDescription("Moby-Dick");
    await expect(cancel).toBeFocused();
    // Assistive technology can dispatch a click without preceding pointer or keyboard events.
    await yes.evaluate((button: HTMLButtonElement) => button.click());
    await expect(alert).toBeHidden();
    await expect(first).toBeFocused();
    await expect(main.getByText("Moby-Dick", { exact: true })).toHaveCount(0);

    await main.getByRole("button", { name: "Table", exact: true }).press("Enter");
    await main.getByRole("button", { name: /Actions.*Accessible EPUB 3/ }).press("Enter");
    await remove.press("Enter");
    await expect(yes).toBeEnabled();
    await expect(cancel).toBeFocused();
    await library.keyboard.press("Tab");
    await expect(yes).toBeFocused();
    await library.keyboard.press("Space");
    await expect(main.getByText("Accessible EPUB 3", { exact: true })).toHaveCount(0);
    await expect(main.getByRole("button", { name: "Import publication" })).toBeFocused();
});
