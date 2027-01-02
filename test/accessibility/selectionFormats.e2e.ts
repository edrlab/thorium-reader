import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { test as readerTest } from "./fixtures";
import { type SelectionPublication, writeSelectionPublication } from "./selectionPublications";

const test = readerTest.extend<{ format: SelectionPublication }>({
    format: ["spread", { option: true }],
    publicationPath: async ({ format }, provide, info) => {
        const extension = ["pdf", "audiobook", "divina"].includes(format) ? format : "epub";
        const file = info.outputPath(format + "." + extension);
        await writeSelectionPublication(file, format);
        await provide(file);
    },
});

function guestState(app: ElectronApplication, page = 0) {
    return app.evaluate(({ webContents }, name) => {
        const guest = webContents.getAllWebContents().find(wc => wc.getType() === "webview" &&
            !wc.isLoading() && wc.getURL() && new URL(wc.getURL()).pathname.endsWith(name));
        if (!guest) return undefined;
        return guest.executeJavaScript(`({
            focused: document.hasFocus(), text: getSelection().toString().trim(),
            active: document.activeElement?.id, type: getSelection().type,
            direction: getComputedStyle(document.documentElement).direction,
            writingMode: getComputedStyle(document.documentElement).writingMode,
            enabled: ${guest.caretBrowsingEnabled}
        })`);
    }, "/page" + page + ".xhtml");
}

async function focusFirstPage(reader: Page, app: ElectronApplication) {
    const view = reader.locator("webview[src*='/page0.xhtml']");
    await expect.poll(() => guestState(app)).toBeTruthy();
    await view.focus();
    await expect.poll(() => guestState(app)).toMatchObject({ focused: true });
}

for (const format of ["pdf", "audiobook", "divina"] as const) {
    test.describe(format, () => {
        test.use({ format });
        test("F7 reports unavailable and leaves keyboard navigation usable", async ({ app, reader }) => {
            const navigation = reader.getByRole("button", { name: "Navigation", exact: true });
            await expect(reader.locator(format === "divina" ? "canvas" : "webview").first()).toBeVisible();
            await navigation.focus();
            await reader.keyboard.press("F7");
            await expect(reader.getByRole("button").getByText("Caret browsing is unavailable for this publication.", { exact: true })).toBeVisible();
            await expect(navigation).toBeFocused();
            expect(await app.evaluate(({ webContents }) => webContents.getAllWebContents()
                .some(w => w.getType() === "webview" && w.caretBrowsingEnabled))).toBe(false);
            await reader.keyboard.press("Enter");
            await expect(reader.getByRole("tab").first()).toBeVisible();
        });
    });
}

async function selectLeftPage(reader: Page, app: ElectronApplication, delayRightPage: boolean) {
    const win = await app.browserWindow(reader);
    await win.evaluate(w => w.setContentSize(1000, 650));
    const views = reader.locator("webview[data-wv-fxl]");
    await expect(views).toHaveCount(2);
    // Both guests can report document.hasFocus(). Check which guest the host is targeting.
    const activePage = () => reader.evaluate(() => document.activeElement?.getAttribute("data-wv-slot"));
    const navigation = reader.getByRole("button", { name: "Navigation", exact: true });
    await navigation.press("Enter");
    await reader.locator("a[data-href='page0.xhtml']").press("Enter");
    await expect.poll(activePage).toBe("left");
    // F7 places a caret in both guests. Control when the other page's initial location arrives.
    const right = await reader.locator("webview[data-wv-slot='right']").evaluateHandle((view, delay) => {
        const state = { location: undefined as Event | undefined, deliver: () => view.dispatchEvent(state.location) };
        const receive = (event: Event) => {
            const message = event as Electron.IpcMessageEvent;
            if (message.channel === "R2_EVENT_READING_LOCATION" && !message.args[0].selectionInfo) {
                if (delay) event.stopImmediatePropagation();
                view.removeEventListener("ipc-message", receive, true);
                state.location = event;
            }
        };
        view.addEventListener("ipc-message", receive, true);
        return state;
    }, delayRightPage);
    await reader.keyboard.press("F7");
    for (const page of [0, 1]) {
        await expect.poll(() => guestState(app, page)).toMatchObject({ enabled: true });
    }
    await expect.poll(() => right.evaluate(state => !!state.location)).toBe(true);
    await reader.keyboard.press("Home");
    await reader.keyboard.press("Shift+End");
    await expect.poll(() => guestState(app)).toMatchObject({ text: "Alpha" });
    const sizes = await views.evaluateAll(elements => elements.map(e => e.getAttribute("data-wv-fxl")));
    await reader.keyboard.press("Control+9");
    for (const [index, size] of sizes.entries()) {
        await expect(views.nth(index)).not.toHaveAttribute("data-wv-fxl", size);
    }
    if (delayRightPage) await right.evaluate(state => state.deliver());
    await right.dispose();
    await expect.poll(activePage).toBe("left");
    await expect.poll(() => guestState(app)).toMatchObject({ focused: true, text: "Alpha" });
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(editor.locator("form p").first()).toHaveText("Alpha");
    return { editor, activePage, navigation };
}

test("a delayed location from the other fixed-layout page preserves the focused selection", async ({ reader, app }) => {
    await selectLeftPage(reader, app, true);
});

for (const { start, toolbar } of [{ start: 0 }, { start: 1 }, { start: 0, toolbar: true }]) {
    const words = ["Alpha", "Bravo"];
    const end = 1 - start;
    const trigger = toolbar ? "toolbar" : "shortcut";
    test(`a delayed ${words[start]} selection cannot replace ${words[end]} via the ${trigger}`, async ({ reader, app }) => {
        const win = await app.browserWindow(reader);
        await win.evaluate(w => w.setContentSize(1000, 650));
        await expect(reader.locator("webview[data-wv-fxl]")).toHaveCount(2);

        const selectHeading = async (page: number) => {
            await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
            await reader.locator(`a[data-href='page${page}.xhtml']`).press("Enter");
            const view = reader.locator(`webview[src*='/page${page}.xhtml']`);
            await expect(view).toBeFocused();
            if (page === start) await reader.keyboard.press("F7");
            await expect.poll(() => guestState(app, page)).toMatchObject({ enabled: true });

            // Wait for the actual IPC event on each page so the delivery order is deterministic.
            const report = await view.evaluateHandle((element, { hold, word }) => {
                const state = { event: undefined as Event | undefined, deliver: () => element.dispatchEvent(state.event) };
                const receive = (event: Event) => {
                    const { channel, args } = event as Electron.IpcMessageEvent;
                    if (channel === "R2_EVENT_READING_LOCATION" && args[0].selectionInfo?.cleanText === word) {
                        if (hold) event.stopImmediatePropagation();
                        element.removeEventListener("ipc-message", receive, true);
                        state.event = event;
                    }
                };
                element.addEventListener("ipc-message", receive, true);
                return state;
            }, { hold: page === start, word: words[page] });
            await reader.keyboard.press("Home");
            await reader.keyboard.press("Shift+End");
            await expect.poll(() => report.evaluate(state => !!state.event)).toBe(true);
            return report;
        };

        const previous = await selectHeading(start);
        const current = await selectHeading(end);
        await current.dispose();
        const target = toolbar ? reader.locator("#annotationButton") : reader.locator(`webview[src*='/page${end}.xhtml']`);
        if (toolbar) await target.focus();
        await previous.evaluate(state => state.deliver());
        await previous.dispose();
        await expect(target).toBeFocused();
        await reader.keyboard.press(toolbar ? "Enter" : "Alt+Shift+a");
        const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
        await expect(editor.locator("form p").first()).toHaveText(words[end]);
        await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect(editor).toBeHidden();
        const highlights = (page: number) => reader.locator(`webview[src*='/page${page}.xhtml']`).evaluate(
            el => (el as Electron.WebviewTag).executeJavaScript(
                "document.querySelectorAll('.R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]').length"));
        await expect.poll(() => highlights(end)).toBe(1);
        expect(await highlights(start)).toBe(0);
    });
}

test("fixed-layout spread keeps selection and annotation on the active page", async ({ reader, app }) => {
    const { editor, activePage, navigation } = await selectLeftPage(reader, app, false);
    await editor.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect.poll(activePage).toBe("left");
    await navigation.press("Enter");
    await reader.locator("a[data-href='page1.xhtml']").press("Enter");
    await expect.poll(activePage).toBe("right");
    await reader.keyboard.press("Home");
    await reader.keyboard.press("Shift+End");
    await expect.poll(() => guestState(app, 1)).toMatchObject({ text: "Bravo" });
    await reader.keyboard.press("Alt+Shift+a");
    await expect(editor.locator("form p").first()).toHaveText("Bravo");
    await editor.getByRole("textbox", { name: "Annotation note" }).fill("Right page");
    await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    await expect.poll(activePage).toBe("right");
    await reader.keyboard.press("F7");
    await expect.poll(() => guestState(app, 1)).toMatchObject({ enabled: false });
    await reader.keyboard.press("ArrowRight");
    await expect.poll(() => guestState(app, 2)).toMatchObject({ enabled: false, text: "" });
    await navigation.press("Enter");
    await reader.getByRole("tab", { name: "Annotations", exact: true }).press("Enter");
    const notes = reader.getByRole("tabpanel", { name: "Annotations" }).locator("ol > li");
    await expect(notes).toHaveCount(1);
    await expect(notes).toContainText("Bravo");
    await expect(notes).toContainText("Right page");
});

test.describe("image-only EPUB", () => {
    test.use({ format: "image" });
    test("F7 cannot create a quotation from a page without text", async ({ reader, app }) => {
        await expect(reader.locator("webview[data-wv-fxl]")).toHaveCount(1);
        await focusFirstPage(reader, app);
        await reader.keyboard.press("F7");
        await expect.poll(() => guestState(app)).toMatchObject({ enabled: true });
        await reader.keyboard.press("Shift+ArrowRight");
        await reader.keyboard.press("Alt+Shift+a");
        await expect(reader.getByRole("button").getByText("Select text before creating an annotation.", { exact: true })).toBeVisible();
        await expect(reader.getByRole("dialog", { name: "Annotation", exact: true })).toBeHidden();
        await reader.keyboard.press("F7");
        await expect.poll(() => guestState(app)).toMatchObject({ enabled: false });
        await reader.keyboard.press("ArrowRight");
        await expect.poll(() => guestState(app, 1)).toMatchObject({ enabled: false, text: "" });
    });
});

for (const format of ["rtl", "vertical"] as const) {
    test.describe(format, () => {
        test.use({ format });
        test("native caret selection preserves the quotation in reading order", async ({ reader, app }) => {
            const vertical = format === "vertical";
            await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
            await reader.locator("a[data-href='page0.xhtml#heading']").press("Enter");
            await expect.poll(() => guestState(app)).toMatchObject({ focused: true, active: "heading" });
            await reader.keyboard.press("F7");
            await expect.poll(() => guestState(app)).toMatchObject({
                enabled: true, focused: true, type: "Caret",
                ...vertical ? { writingMode: "vertical-rl" } : { direction: "rtl" },
            });
            const text = vertical ? "日本語" : "مرحبا";
            for (const _char of text) await reader.keyboard.press(vertical ? "Shift+ArrowDown" : "Shift+ArrowLeft");
            await expect.poll(() => guestState(app)).toMatchObject({ text });
            await reader.keyboard.press("Alt+Shift+a");
            await expect(reader.getByRole("dialog", { name: "Annotation", exact: true }).locator("form p").first()).toHaveText(text);
        });
    });
}

test.describe("media overlays", () => {
    test.use({ format: "overlay" });
    test("an annotation shortcut during synchronized playback leaves the editor closed", async ({ app, reader }) => {
        await focusFirstPage(reader, app);
        await reader.keyboard.press("F7");
        await expect.poll(() => guestState(app)).toMatchObject({ enabled: true });
        await reader.getByRole("button", { name: "Activate Readaloud" }).press("Enter");
        await expect.poll(() => reader.evaluate(() => Array.from(document.querySelectorAll("audio")).some(a =>
            !a.paused && a.currentTime > 0))).toBe(true);
        await focusFirstPage(reader, app);
        await reader.keyboard.press("Shift+ArrowRight");
        await reader.keyboard.press("Alt+Shift+a");
        await expect(reader.getByRole("button").getByText("Stop read aloud or audio playback before creating an annotation.", { exact: true })).toBeVisible();
        await expect(reader.getByRole("dialog", { name: "Annotation", exact: true })).toBeHidden();
    });
});

for (const format of ["columns", "rtlColumns"] as const) {
    test.describe(format, () => {
        test.use({ format });
        test("selection spans an odd number of columns and stays snapped after a font change", async ({ app, reader }) => {
            const rtl = format === "rtlColumns";
            const win = await app.browserWindow(reader);
            await win.evaluate(w => w.setContentSize(1100, 620));
            await reader.getByRole("button", { name: "Reader settings" }).click();
            await reader.getByRole("tab", { name: "Display", exact: true }).click();
            const two = reader.getByRole("radio", { name: "2 cols", exact: true });
            await two.press("Space");
            await expect(two).toBeChecked();
            await reader.keyboard.press("Escape");
            await expect(two).toBeHidden();
            await reader.getByRole("button", { name: "Navigation", exact: true }).press("Enter");
            await reader.locator("a[data-href='page0.xhtml#heading']").press("Enter");
            await expect.poll(() => guestState(app)).toMatchObject({ focused: true, active: "heading" });
            await reader.keyboard.press("F7");
            await expect.poll(() => guestState(app)).toMatchObject({ enabled: true, type: "Caret" });

            const view = reader.locator("webview[src*='/page0.xhtml']");
            const layout = () => view.evaluate(element => (element as Electron.WebviewTag).executeJavaScript(`(() => {
                const root = document.documentElement;
                const sel = getSelection();
                const endpoint = document.createRange();
                endpoint.setStart(sel.focusNode, sel.focusOffset);
                const edge = endpoint.getBoundingClientRect();
                const columns = Array.from(document.querySelectorAll("h1,p"), p =>
                    Math.round((p.getBoundingClientRect().left + root.scrollLeft) * 2 / root.clientWidth));
                return {
                    columns: columns.map(x => x - columns[0]),
                    page: root.scrollLeft / root.clientWidth,
                    visible: edge.height > 0 && edge.left >= 0 && edge.right <= root.clientWidth,
                    text: sel.toString().replace(/\\s+/g, " ").trim(),
                };
            })()`));
            await expect.poll(layout).toMatchObject({ columns: rtl ? [0, -1, -2] : [0, 1, 2], page: 0 });
            await reader.keyboard.press("Shift+ArrowDown");
            await reader.keyboard.press("Shift+ArrowDown");
            await reader.keyboard.press("Shift+End");
            const text = rtl ? "مرحبا عالم كتاب" : "Alpha Bravo Charlie";
            const end = { page: rtl ? -1 : 1, visible: true, text };
            await expect.poll(layout).toMatchObject(end);
            // Replay delayed focus while the blank column is missing. A later resize
            // callback could hide a half-spread jump, so check the first scroll.
            const firstPage = await view.evaluate(async element => {
                const guest = element as Electron.WebviewTag;
                await guest.executeJavaScript(`
                    document.documentElement.scrollLeft = 0;
                    document.getElementById("r2-extra-column-pad")?.remove();
                `);
                await guest.send("R2_EVENT_FOCUS_READING_LOC");
                return guest.executeJavaScript(`new Promise(resolve => {
                    const root = document.documentElement;
                    function onScroll() {
                        if (!root.scrollLeft) return;
                        document.removeEventListener("scroll", onScroll);
                        resolve(root.scrollLeft / root.clientWidth);
                    }
                    document.addEventListener("scroll", onScroll);
                    onScroll();
                })`);
            });
            expect(firstPage).toBe(end.page);
            await expect.poll(layout).toMatchObject(end);
            await view.evaluate(element => (element as Electron.WebviewTag).executeJavaScript(`
                document.body.style.setProperty("font-size", "135%", "important");
                document.getElementById("r2-extra-column-pad")?.remove();
                document.documentElement.scrollLeft = 0;
                window.dispatchEvent(new Event("resize"));
                window.dispatchEvent(new Event("resize"));
            `));
            await expect.poll(layout).toMatchObject(end);
            await reader.keyboard.press("Shift+PageUp");
            await expect.poll(layout).toMatchObject({ page: 0, visible: true });
            await reader.keyboard.press("Shift+PageDown");
            await reader.keyboard.press("Shift+End");
            await expect.poll(layout).toMatchObject(end);
            await reader.keyboard.press("Alt+Shift+a");
            await expect(reader.getByRole("dialog", { name: "Annotation", exact: true }).locator("form p").first()).toHaveText(text);
        });
    });
}
