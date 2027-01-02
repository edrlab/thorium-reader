import { expect, type Page } from "@playwright/test";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { expectPositionAnnouncement, test } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

test("follow an EPUB link and return to it through keyboard history", async ({ desktop }, info) => {
    const file = info.outputPath("linked.epub");
    await writeSelectionPublication(file, "pageList");
    await desktop.importBook(file);
    const reader = await desktop.openBook("pageList");
    await desktop.waitForChapter("page0.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 1/3");
    const view = reader.locator("webview[src*='/page0.xhtml']");
    await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript("document.querySelector('a').click()"));
    await desktop.waitForChapter("page2.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 3/3");
    await reader.keyboard.press("Control+Backspace");
    await desktop.waitForChapter("page0.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 1/3");
    await reader.keyboard.press("Control+Shift+Backspace");
    await desktop.waitForChapter("page2.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 3/3");
});

test.fixme("TODO #4323: Shift-clicking the page arrows jumps between the first and last chapters", async ({ desktop }, info) => {
    const file = info.outputPath("arrows.epub");
    await writeSelectionPublication(file, "pageList");
    await desktop.importBook(file);
    const reader = await desktop.openBook("pageList");
    await desktop.waitForChapter("page0.xhtml");
    for (const [direction, page] of [["forward", "2"], ["backward", "0"]]) {
        await reader.getByRole("button", { name: "Go " + direction, exact: true }).click({ modifiers: ["Shift"] });
        await desktop.waitForChapter("page" + page + ".xhtml");
    }
});

test("RTL page arrows turn two-column spreads left and bring the first column back", { tag: "@layout" }, async ({ desktop }, info) => {
    const file = info.outputPath("columns.epub");
    await writeSelectionPublication(file, "rtlColumns");
    await desktop.importBook(file);
    const reader = await desktop.openBook("rtlColumns");
    await desktop.resize(reader, 1100, 700);
    await desktop.waitForChapter("page0.xhtml");
    await reader.getByRole("button", { name: "Reader settings", exact: true }).click();
    await reader.getByRole("tab", { name: "Display", exact: true }).click();
    const two = reader.getByRole("radio", { name: "2 cols", exact: true });
    await two.press("Space");
    await expect(two).toBeChecked();
    await reader.keyboard.press("Escape");
    await expect(two).toBeHidden();
    const view = reader.locator("webview[src*='/page0.xhtml']");
    // The guest restores its location asynchronously after reflow, even after the columns fit.
    const reflow = await view.evaluateHandle(element => {
        const state = { ready: false };
        const receive = (event: Event) => {
            if ((event as Electron.IpcMessageEvent).channel === "R2_EVENT_READING_LOCATION" &&
                element.clientHeight === 356) {
                state.ready = true;
                element.removeEventListener("ipc-message", receive);
            }
        };
        element.addEventListener("ipc-message", receive);
        return state;
    });
    await desktop.resize(reader, 1100, 620);
    await expect.poll(() => reflow.evaluate(state => state.ready)).toBe(true);
    const next = reader.getByRole("button", { name: "Go forward", exact: true });
    const previous = reader.getByRole("button", { name: "Go backward", exact: true });
    for (const [action, offset] of [[undefined, 0], [next, -1000], [previous, 0]] as const) {
        if (action) await action.click();
        await expect(async () => {
            const [forward, backward, guest] = await Promise.all([box(next), box(previous), box(view)]);
            expectBox("RTL forward on left", forward, { x: 2, y: guest.centerY - 150, width: 50, height: 300 });
            expectBox("RTL backward on right", backward, { x: 1046, y: guest.centerY - 150, width: 50, height: 300 });
            expectBox("RTL guest", guest, { x: 50, y: 145, width: 1000, height: 356 });
            const { scroll, total, columns } = await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`({
                scroll: document.documentElement.scrollLeft,
                total: document.documentElement.scrollWidth,
                columns: Array.from(document.querySelectorAll("h1,p"), p => p.getBoundingClientRect().right)
            })`));
            // Wait for the navigator to pad the odd last column after the resize.
            expectPx("Two full RTL spreads", total, 2 * guest.width);
            expectPx("RTL spread offset", scroll, offset);
            expectPx("Second column to the left", columns[0] - columns[1], guest.width / 2);
            expectPx("Third column on next spread", columns[0] - columns[2], guest.width);
            const current = columns[offset === 0 ? 0 : 2];
            expect(current).toBeGreaterThan(guest.width / 2);
            expect(current).toBeLessThanOrEqual(guest.width);
        }, "RTL spread at " + offset).toPass({ timeout: 10_000 });
    }
});

async function openImageViewer(reader: Page) {
    const view = reader.locator("webview[src*='/page0.xhtml']");
    await expect(view).toBeVisible();
    const position = await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const rect = document.querySelector("img").getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`));
    // The first click outlines the image. Activating it again opens the viewer.
    await view.click({ position, modifiers: ["Shift"] });
    await view.click({ position });
    const viewer = reader.getByRole("dialog", { name: "Image viewer (zoom)" });
    const image = viewer.getByRole("img", { name: "Panel" });
    await expect(image).toBeVisible();
    return { view, viewer, image };
}

test("zooming an EPUB image keeps the viewer centered and its controls fixed", { tag: "@layout" }, async ({ desktop }, info) => {
    const file = info.outputPath("panel.epub");
    await writeSelectionPublication(file, "image");
    await desktop.importBook(file);
    const reader = await desktop.openBook("image");
    await desktop.resize(reader, 1100, 700);
    await desktop.waitForChapter("page0.xhtml");
    await expect(async () => {
        expectPx("Fitted image page", (await box(reader.locator("webview[src*='/page0.xhtml']"))).height, 586);
    }).toPass({ timeout: 10_000 });
    const { viewer, image } = await openImageViewer(reader);
    const controls = ["Zoom In", "Zoom Out", "Reset Zoom"];
    for (const action of ["Zoom In", "Reset Zoom"]) {
        await viewer.getByTitle(action).click();
        await expect(async () => {
            const [frame, close, ...buttons] = await Promise.all([
                box(viewer), box(viewer.getByRole("button", { name: "Close", exact: true })),
                ...controls.map(name => box(viewer.getByTitle(name))),
            ]);
            expectPx("Viewer center X", frame.centerX, 550);
            expectPx("Viewer center Y", frame.centerY, 350);
            expectBox("Close viewer", close, { x: frame.right - 41, y: frame.y + 6, width: 30, height: 30 });
            buttons.forEach((rect, i) => {
                expectPx(controls[i] + " center X", rect.centerX, frame.centerX + (i - 1) * 34);
                expectPx(controls[i] + " center Y", rect.centerY, frame.bottom - 31);
            });
            const scale = await image.evaluate(el => el.getBoundingClientRect().width / el.clientWidth);
            if (action === "Zoom In") expect(scale).toBeGreaterThan(1.1);
            else expect(scale).toBeCloseTo(1);
        }).toPass({ timeout: 10_000 });
    }
    await reader.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
});

test("the image viewer preserves alternative text, zooms both ways and returns to the fixed page", async ({ desktop }, info) => {
    const file = info.outputPath("panel.epub");
    await writeSelectionPublication(file, "image");
    await desktop.importBook(file);
    const reader = await desktop.openBook("image");
    await desktop.waitForChapter("page0.xhtml");
    const { view, viewer, image } = await openImageViewer(reader);
    const scale = () => image.evaluate(el => el.getBoundingClientRect().width / el.clientWidth);
    await expect.poll(scale).toBeCloseTo(1);
    for (const direction of ["In", "Out"]) {
        await viewer.getByTitle("Zoom " + direction).click();
        if (direction === "In") await expect.poll(scale).toBeGreaterThan(1.1);
        else await expect.poll(scale).toBeLessThan(0.9);
        await viewer.getByTitle("Reset Zoom").click();
        await expect.poll(scale).toBeCloseTo(1);
    }
    await reader.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(view).toBeVisible();
});

test("Japanese search skips pronunciation guides and embedded CSS and cycles across chapters", async ({ desktop }, info) => {
    const file = info.outputPath("ruby.epub");
    await writeSelectionPublication(file, "ruby");
    await desktop.importBook(file);
    const reader = await desktop.openBook("ruby");
    await desktop.waitForChapter("page0.xhtml");
    await reader.getByRole("button", { name: "Search publication" }).click();
    const input = reader.getByRole("searchbox");
    await input.fill("新聞");
    await input.press("Enter");
    const matches = reader.getByRole("button", { name: "2 matches", exact: true });
    await expect(matches).toBeEnabled();
    await matches.click();
    const panel = reader.getByRole("tabpanel", { name: "Search" });
    const results = panel.locator("a[data-href]");
    await expect(results).toHaveCount(2);
    await results.first().press("Enter");
    await expect(panel).toBeHidden();
    await reader.keyboard.press("F3");
    await desktop.waitForChapter("page1.xhtml");
    await reader.keyboard.press("Shift+F3");
    await desktop.waitForChapter("page0.xhtml");
    for (const term of ["しんぶん", "privateStyle"]) {
        await reader.keyboard.press("Control+f");
        await expect(input).toBeFocused();
        await input.fill(term);
        await input.press("Enter");
        await expect(reader.getByRole("button", { name: "no matches" })).toBeDisabled();
        await input.press("Escape");
        await expect(input).toBeHidden();
    }
});

test("Go to page is disabled for a reflowable EPUB without a page list", async ({ desktop }, info) => {
    const file = info.outputPath("ruby.epub");
    await writeSelectionPublication(file, "ruby");
    await desktop.importBook(file);
    const reader = await desktop.openBook("ruby");
    await desktop.waitForChapter("page0.xhtml");
    const navigation = reader.getByRole("button", { name: "Navigation", exact: true });
    await test.step.skip("TODO #4322: the unavailable Go to page shortcut preserves focus and leaves navigation closed", async () => {
        await navigation.press("Control+Shift+p");
        await expect(navigation).toHaveAttribute("aria-pressed", "false");
        await expect(navigation).toBeFocused();
    });
    await navigation.click();
    await expect(reader.getByRole("tab", { name: "Go to page" })).toBeDisabled();
    await expect(reader.getByRole("tab", { name: "Table of Contents" })).toHaveAttribute("aria-selected", "true");
});

for (const [kind, page, title] of [
    ["spread", "3", "TODO #4325: Go to page uses fixed-layout spine numbers"],
    ["pageList", "13", "Go to page uses EPUB page labels"],
    ["fixedLabels", "13", "TODO #4325: Go to page uses fixed-layout labels"],
] as const) {
    const journey = kind === "pageList" ? test : test.fixme;
    journey(title, async ({ desktop }, info) => {
        const path = info.outputPath(kind + ".epub");
        await writeSelectionPublication(path, kind);
        await desktop.importBook(path);
        const reader = await desktop.openBook(kind);
        await expect(reader.locator("webview[src*='/page0.xhtml']")).toBeVisible();
        await reader.getByRole("button", { name: "Navigation", exact: true }).click();
        const tab = reader.getByRole("tab", { name: "Go to page" });
        await expect(tab).toBeEnabled();
        await tab.click();
        const input = reader.getByRole("combobox", { name: "Enter page number" });
        const go = reader.getByRole("button", { name: "Go to", exact: true });
        const expectInvalidPage = async (invalid: string) => {
            await input.fill(invalid);
            await go.click();
            await expect(reader.getByRole("alert").filter({ hasText: "Page break does not exist" })).toBeVisible();
            await expect(tab).toBeVisible();
        };
        await expectInvalidPage("99");
        if (kind === "spread") {
            await test.step.skip("TODO #4326: reject malformed numeric spine positions", async () => {
                await expectInvalidPage("2.5");
                await expectInvalidPage("2x");
            });
        } else {
            await expectInvalidPage("2.5");
            await expectInvalidPage("2x");
        }
        await input.fill(page);
        await reader.getByRole("option", { name: page, exact: true }).click();
        await expect(input).toHaveValue(page);
        await go.click();
        await expect(tab).toBeHidden();
        await expect(reader.locator("webview[src*='/page2.xhtml']")).toBeVisible();
        await reader.keyboard.press("Control+Shift+p");
        await expect(input).toBeFocused();
        await expect(reader.locator("#reader-menu-tab-gotopage-label")).toContainText(page);
    });
}
