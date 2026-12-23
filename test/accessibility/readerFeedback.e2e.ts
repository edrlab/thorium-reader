import { expect } from "@playwright/test";
import { enableScreenReader, openPreface, selectPreface, test } from "./fixtures";
import { expectContrast } from "./contrast";

test("filtering a card onto the previous page leaves focus on Filter Options", { tag: "@screen-reader" }, async ({ app, library, reader }) => {
    if (process.env.THORIUM_TEST_SCREEN_READER === "1") {
        await enableScreenReader(app, library, reader);
    }
    const guest = await openPreface(reader, app);
    await reader.keyboard.press("F7");
    await expect.poll(() => app.evaluate(({ webContents }, id) => webContents.fromId(id)?.caretBrowsingEnabled, guest)).toBe(true);
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    const heading = "Preface";
    // The six tagged notes sort after the only untagged note in Last created order.
    for (let index = 0; index < heading.length; index++) {
        await expect.poll(() => reader.evaluate(() => document.activeElement?.tagName)).toBe("WEBVIEW");
        await expect.poll(() => app.evaluate(({ webContents }, id) =>
            webContents.fromId(id)?.executeJavaScript("document.hasFocus()"), guest)).toBe(true);
        await app.evaluate(({ webContents }, { id, offset }) => webContents.fromId(id)?.executeJavaScript(`
            new Promise(resolve => {
                getSelection().collapse(document.getElementById("preface_h").firstChild, ${offset});
                requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
            })`), { id: guest, offset: index });
        const reported = await reader.locator("webview").first().evaluateHandle((view, letter) => {
            const state = { selected: false };
            const receive = (event: Event) => {
                const { channel, args } = event as Electron.IpcMessageEvent;
                if (channel === "R2_EVENT_READING_LOCATION" && args[0].selectionInfo?.cleanText === letter) {
                    view.removeEventListener("ipc-message", receive);
                    state.selected = true;
                }
            };
            view.addEventListener("ipc-message", receive);
            return state;
        }, heading[index]);
        await reader.keyboard.press("Shift+ArrowRight");
        await expect.poll(() => reported.evaluate(state => state.selected)).toBe(true);
        await reported.dispose();
        await expect.poll(() => app.evaluate(({ webContents }, id) =>
            webContents.fromId(id)?.executeJavaScript("getSelection().toString()"), guest)).toBe(heading[index]);
        await reader.keyboard.press("Alt+Shift+a");
        await expect(editor.locator("form p").first()).toHaveText(heading[index]);
        await editor.getByRole("textbox", { name: "Annotation note" }).fill("Letter " + index);
        if (index < 6) {
            const tag = editor.getByRole("combobox", { name: "Tag" });
            await tag.fill("Opening");
            await tag.press("Tab");
        }
        await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect(editor).toBeHidden();
        // The editor can close before the guest regains focus and draws the annotation.
        await expect.poll(() => app.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript(
            'document.hasFocus() && document.querySelectorAll(".R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]").length'), guest)).toBe(index + 1);
    }

    await reader.keyboard.press("Control+Shift+a");
    const panel = reader.getByRole("tabpanel", { name: "Annotations" });
    await expect(panel).toBeFocused();
    const page = panel.getByRole("combobox", { name: "Page" });
    await panel.getByRole("button", { name: "Next", exact: true }).press("Enter");
    await expect(page).toHaveValue("2");
    await expect(page).toBeFocused();
    const cards = panel.locator("ol > li");
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText("Letter 1");
    const tag = cards.first().getByRole("button", { name: /Opening$/ });
    await tag.focus();
    const handoff = await tag.evaluateHandle(button => {
        const messages: string[] = [];
        const status = button.closest('[role="tabpanel"]').querySelector('[role="status"]');
        const observer = new MutationObserver(() => {
            if (status.textContent) messages.push(status.textContent);
        });
        observer.observe(status, { childList: true, subtree: true, characterData: true });
        const state = { target: "", messages, observer };
        button.addEventListener("blur", event => {
            if (event instanceof FocusEvent && event.relatedTarget instanceof HTMLElement) {
                state.target = event.relatedTarget.getAttribute("aria-label") || "";
            }
        }, { once: true });
        return state;
    });
    await tag.press("Space");
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText("Letter 0");
    await expect(panel.getByRole("status")).toHaveText("Filter by Tag: Opening. 6 matches");
    await expect(panel.getByRole("button", { name: "Filter Options (1)", exact: true })).toBeFocused();
    await expect(panel.getByRole("button", { name: "Filter Options (1)", exact: true })).toHaveAttribute("title", "Filter Options (1)");
    expect(await handoff.evaluate(state => state.target)).toMatch(/^Filter Options/);
    expect(await handoff.evaluate(state => {
        state.observer.disconnect();
        return state.messages;
    })).toEqual(["Filter by Tag: Opening. 6 matches"]);
    await handoff.dispose();
});

for (const kind of ["Bookmark", "Annotation"]) {
    test(`${kind} sorting and filters survive Escape and docked deletion focuses the adjacent note`, async ({ app, reader }) => {
        const { selection } = await selectPreface(reader, app);
        const editor = reader.getByRole("dialog", { name: kind, exact: true });
        const first = "First section note";
        const second = "Second section note";
        for (const note of [first, second]) {
            if (note === second) {
                await reader.keyboard.press("Control+PageDown");
                const nextSelection = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
                    .find(wc => wc.getType() === "webview" && wc.getURL().includes("/pr01s02.xhtml") &&
                        !wc.isLoading() && wc.caretBrowsingEnabled)
                    ?.executeJavaScript("document.hasFocus() && [getSelection().type, getSelection().toString()]"));
                await expect.poll(nextSelection).toEqual(["Caret", ""]);
                await expect.poll(() => reader.evaluate(() => document.activeElement?.tagName)).toBe("WEBVIEW");
                for (let i = 0; i < 5; i++) {
                    await reader.keyboard.press("Shift+ArrowRight");
                }
                await expect.poll(nextSelection).toEqual(["Range", "Using"]);
            }
            await reader.keyboard.press(kind === "Bookmark" ? "Alt+Shift+b" : "Alt+Shift+a");
            await expect(editor, `Open ${kind} for ${note}`).toBeVisible();
            await editor.getByRole("textbox", { name: `${kind} note` }).fill(note);
            if (note === second) {
                await editor.getByRole("radio", { name: "Green", exact: true }).press("Space");
            }
            await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
            await expect(editor).toBeHidden();
            if (note === first) {
                await expect.poll(selection).toMatchObject({ focused: true });
            }
        }

        await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
        const name = `${kind}s`;
        await reader.getByRole("tab", { name, exact: true }).press("Enter");
        const panel = reader.getByRole("tabpanel", { name });
        const notes = panel.locator("ol > li").filter({ hasText: /section note/ });
        await expect(notes).toHaveCount(2);
        await expect(notes.first()).toContainText(second);
        const sort = panel.getByRole("button", { name: "Sorting Options", exact: true });
        await expect(sort).toHaveAccessibleDescription("Last created");
        await sort.press("Space");
        const list = reader.getByRole("listbox", { name: "Sorting Options" });
        await expect(list.getByRole("option", { name: "Last created", selected: true })).toBeVisible();
        await reader.keyboard.press("Home");
        const progression = list.getByRole("option", { name: "Progression" });
        await expect(progression).toBeFocused();
        await expect(progression).toHaveCSS("outline-style", "solid");
        await reader.keyboard.press("Space");
        await expect(progression).toHaveAttribute("aria-selected", "true");
        await reader.keyboard.press("Escape");
        await expect(sort).toBeFocused();
        await expect(sort).toHaveAccessibleDescription("Progression");
        await expect(notes.first()).toContainText(first);

        const filter = panel.getByRole("button", { name: /^Filter Options/ });
        await expect(filter).toHaveAccessibleName("Filter Options (0)");
        await filter.press("Enter");
        const dialog = reader.getByRole("dialog", { name: "Filter Options", exact: true });
        const status = dialog.getByRole("status");
        await expect(status).toHaveText("Filter Options (0)");
        const green = dialog.getByRole("row", { name: "Green", exact: true });
        await expect(green.locator("span[aria-hidden]")).toBeVisible();
        await green.press("Space");
        await expect(green).toHaveAttribute("aria-selected", "true");
        await expect(status).toHaveText("Filter Options (1)");
        await reader.keyboard.press("Escape");
        await expect(filter).toBeFocused();
        await expect(filter).toHaveAccessibleName("Filter Options (1)");
        await expect(notes).toHaveCount(1);
        await expect(notes.first()).toContainText(second);
        const badge = filter.locator("span[aria-hidden]");
        await expect(badge).toHaveText("1");
        await expectContrast(badge);

        await filter.press("Enter");
        await expect(green).toHaveAttribute("aria-selected", "true");
        const all = dialog.getByRole("button", { name: "All: Filter by Color" });
        const none = dialog.getByRole("button", { name: "None: Filter by Color" });
        await all.press("Enter");
        const colors = dialog.getByRole("grid", { name: "Filter by Color" }).getByRole("row");
        await expect(status).toHaveText(`Filter Options (${await colors.count()})`);
        await none.focus();
        await all.hover();
        for (const theme of ["light", "dark"]) {
            await reader.evaluate(value => document.body.dataset.theme = value, theme);
            await expectContrast(all);
        }
        await none.press("Enter");
        await expect(status).toHaveText("Filter Options (0)");
        if (kind === "Annotation") {
            const underline = dialog.getByRole("row", { name: "Underline", exact: true });
            await underline.press("Space");
            await expect(underline).toHaveAttribute("aria-selected", "true");
            await expect(status).toHaveText("Filter Options (1)");
            await underline.press("Space");
            await expect(status).toHaveText("Filter Options (0)");
        }
        await reader.keyboard.press("Escape");
        await expect(filter).toBeFocused();
        await expect(filter).toHaveAccessibleName("Filter Options (0)");
        await expect(notes).toHaveCount(2);

        await reader.getByRole("button", { name: "Dock panel to the right" }).press("Enter");
        const dock = reader.getByRole("region", { name, exact: true });
        const rows = dock.locator("ol > li").filter({ hasText: /section note/ });
        await expect(rows).toHaveCount(2);
        const deleteFirst = kind === "Bookmark";
        const target = deleteFirst ? rows.first() : rows.last();
        const remaining = await (deleteFirst ? rows.last() : rows.first())
            .getByRole("button", { name: /^Go to the content/ }).getAttribute("id");
        expect(remaining).toBeTruthy();
        await target.getByRole("button", { name: "Delete", exact: true }).press("Enter");
        const confirmation = reader.getByRole("dialog", { name: "Delete", exact: true });
        await expect(confirmation.getByRole("button", { name: "Cancel" })).toBeFocused();
        await reader.keyboard.press("Tab");
        await expect(confirmation.getByRole("button", { name: "Delete" })).toBeFocused();
        await reader.keyboard.press("Enter");
        await expect(confirmation).toBeHidden();
        await expect(rows).toHaveCount(1);
        const destination = rows.getByRole("button", { name: /^Go to the content/ });
        await expect(destination).toHaveAttribute("id", remaining);
        await expect(destination).toBeFocused();
    });
}

for (const kind of ["Bookmark", "Annotation"] as const) {
    test(`${kind} tag and creator filters expose distinct status messages for the same count with optimization on`, { tag: "@screen-reader" }, async ({ app, library, reader }) => {
        await enableScreenReader(app, library, reader);
        await library.bringToFront();
        const settings = library.getByRole("button", { name: "Application Settings" });
        await settings.press("Enter");
        const dialog = library.getByRole("dialog", { name: "Settings", exact: true });
        await dialog.getByRole("tab", { name: "Advanced", exact: true }).press("Enter");
        const creator = dialog.getByRole("textbox", { name: "Name", exact: true });
        await creator.fill("Alex");
        await dialog.getByRole("button", { name: "Close", exact: true }).press("Enter");
        await expect(settings).toBeFocused();
        // The creator is saved on a debounce. Reopen settings until the saved value is available.
        await expect.poll(async () => {
            await settings.press("Enter");
            await dialog.getByRole("tab", { name: "Advanced", exact: true }).press("Enter");
            const saved = await creator.inputValue();
            await dialog.getByRole("button", { name: "Close", exact: true }).press("Enter");
            return saved;
        }).toBe("Alex");
        await reader.bringToFront();

        await selectPreface(reader, app);
        await reader.keyboard.press(kind === "Bookmark" ? "Alt+Shift+b" : "Alt+Shift+a");
        const editor = reader.getByRole("dialog", { name: kind, exact: true });
        await editor.getByRole("textbox", { name: kind + " note" }).fill("Keep this note");
        const tag = editor.getByRole("combobox", { name: "Tag" });
        await tag.fill("Opening");
        await tag.press("Tab");
        await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect(editor).toBeHidden();
        // Switch immediately, before the highlight finishes redrawing in the publication.
        await reader.keyboard.press(kind === "Bookmark" ? "Control+Shift+b" : "Control+Shift+a");
        const section = kind + "s";
        const panel = reader.getByRole("tabpanel", { name: section });
        await expect(panel).toBeFocused();
        await reader.keyboard.press(kind === "Bookmark" ? "Control+Shift+a" : "Control+Shift+b");
        await expect(reader.getByRole("tabpanel", { name: kind === "Bookmark" ? "Annotations" : "Bookmarks" })).toBeFocused();
        await reader.keyboard.press(kind === "Bookmark" ? "Control+Shift+b" : "Control+Shift+a");
        await expect(panel).toBeFocused();
        // Recreate the Windows focus gap between Control and the rest of the chord.
        await reader.keyboard.down("Control");
        try {
            await panel.evaluate((element: HTMLElement) => element.blur());
            await reader.keyboard.press(kind === "Bookmark" ? "Shift+a" : "Shift+b");
        } finally {
            await reader.keyboard.up("Control");
        }
        await expect(reader.getByRole("tabpanel", { name: kind === "Bookmark" ? "Annotations" : "Bookmarks" })).toBeFocused();
        await reader.keyboard.press(kind === "Bookmark" ? "Control+Shift+b" : "Control+Shift+a");
        await expect(panel).toBeFocused();
        const card = panel.locator("ol > li").first();
        const status = panel.getByRole("status");
        await expect(card).toContainText("Keep this note");
        for (const [label, expected] of [
            ["Tag Opening", "Filter by Tag: Opening. 1 match"],
            ["Filter by Alex", "Filter by Creator: Alex. 1 match"],
        ]) {
            const filter = card.getByRole("button", { name: label, exact: true });
            await filter.press("Space");
            await expect(filter).toBeFocused();
            await expect(status).toHaveText(expected);
        }
    });
}
