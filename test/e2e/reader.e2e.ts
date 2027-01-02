import { expect } from "@playwright/test";
import { resolve } from "node:path";
import { openPreface } from "../accessibility/fixtures";
import { expectPositionAnnouncement, test } from "./fixtures";
import { box, expectBox, expectPx, expectRestoredPixels } from "./layout";

const sample = resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub");

test("EPUB pages and controls follow both docks and recover after undocking", { tag: "@layout" }, async ({ desktop }) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    const button = (name: string) => reader.getByRole("button", { name, exact: true });
    const panel = reader.getByRole("region", { name: "Reader settings", exact: true });
    const chapter = reader.locator("webview[src*='/pr01.xhtml']");

    async function checkPage(width: number, height: number, dock?: "left" | "right") {
        await expect(async () => {
            const [toolbar, main, viewport, guest, previous, next, history] = await Promise.all([
                box(reader.getByRole("navigation", { name: "toolbar" })), box(reader.locator("#main")),
                box(reader.locator("#publication_viewport")), box(chapter),
                box(button("Go backward")), box(button("Go forward")), box(button("Jump back in navigation history")),
            ]);
            expectBox("Toolbar", toolbar, { x: 0, y: 0, width, height: 70 });
            expectBox("Reading area", main, { x: 0, y: toolbar.bottom, width, height: height - 70 - 44 });
            expectBox("Footer history", history, { x: 20, y: height - 37, width: 30, height: 30 });
            const dockWidth = 370;
            if (dock) {
                expectBox(`${dock} dock`, await box(panel), {
                    x: dock === "left" ? 0 : width - dockWidth, y: main.y, width: dockWidth, height: main.height,
                });
            }
            const arrow = { y: main.centerY - 150, width: 50, height: 300 };
            expectBox("Previous page", previous, { ...arrow, x: dock === "left" ? dockWidth + 2 : 2 });
            const rightInset = dock === "right" ? dockWidth + 3 : 4;
            expectBox("Next page", next, { ...arrow, x: width - rightInset - arrow.width });
            const start = dock === "left" ? previous.right : 50;
            const end = dock === "right" ? next.x : width - 50;
            expectBox("Paged viewport", viewport, {
                x: start, y: main.y + 75, width: end - start, height: main.height - 150,
            });
            expectBox("EPUB webview", guest, viewport);
        }, `Paged EPUB at ${width}×${height}, ${dock ?? "no"} dock`).toPass({ timeout: 10_000 });
    }

    await desktop.resize(reader, 1100, 700);
    await checkPage(1100, 700);
    await button("Reader settings").click();
    await button("Dock panel to the right").click();
    await checkPage(1100, 700, "right");
    await desktop.resize(reader, 960, 680);
    await checkPage(960, 680, "right");
    await button("Dock panel to the left").click();
    await checkPage(960, 680, "left");
    await desktop.resize(reader, 800, 640);
    await button("Show panel as a modal popup").click();
    const modal = reader.getByRole("dialog", { name: "Reader settings", exact: true });
    await expect(modal).toBeVisible();
    await expect(async () => {
        const settings = await box(modal);
        expectPx("Settings left inset", settings.x, 16);
        expectPx("Settings right inset", 800 - settings.right, 16);
        expectPx("Settings center Y", settings.centerY, 320);
    }).toPass({ timeout: 10_000 });
    await reader.keyboard.press("Escape");
    await expect(modal).toBeHidden();
    await checkPage(800, 640);
});

test("reader settings align tabs, content and controls across sections", { tag: "@layout" }, async ({ desktop }) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    await desktop.resize(reader, 1100, 700);
    await reader.getByRole("button", { name: "Reader settings", exact: true }).click();
    const dialog = reader.getByRole("dialog", { name: "Reader settings", exact: true });
    const controls = ["Dock panel to the left", "Dock panel to the right", "Show panel as a modal popup", "Close"];
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    const sections = [
        { name: "Text", first: "Font", role: "heading", x: 20, y: 10 },
        { name: "Display", first: "Theme", role: "heading", x: 0, y: 0 },
        { name: "Advanced", first: "Enable MathJax", role: "checkbox", x: 5, y: 0 },
    ] as const;
    for (const [index, { name, first, role, x, y }] of sections.entries()) {
        await dialog.getByRole("tab", { name, exact: true }).click();
        const tab = dialog.getByRole("tab", { name, exact: true, selected: true });
        const panel = dialog.getByRole("tabpanel", { name, exact: true });
        await expect(panel).toBeVisible();
        await expect(async () => {
            const [frame, list, selected, title, content, item, ...buttons] = await Promise.all([
                box(dialog), box(dialog.getByRole("tablist")), box(tab),
                box(dialog.getByRole("heading", { name, exact: true, level: 2 })),
                box(panel), box(panel.getByRole(role, { name: first, exact: true })),
                ...controls.map(label => box(button(label))),
            ]);
            expectPx("Tab list left", list.x, frame.x);
            expectPx("Tab list top", list.y, frame.y + 20);
            expectPx("Tab list width", list.width, (frame.width - 2) / 3);
            expectBox(name + " tab", selected, {
                x: list.x + list.width * 0.1, y: list.y + index * (32 + 5), width: list.width * 0.8, height: 32,
            });
            expectPx(name + " title left", title.x, frame.x + frame.width * 0.33 + 25);
            expectPx(name + " title top", title.y, frame.y + 10);
            expectPx(name + " panel left", content.x, list.right + 2 + 25);
            expectPx(name + " panel top", content.y, frame.y + 50 + 30);
            expectPx(first + " left", item.x, content.x + x);
            if (role === "checkbox") {
                const label = await box(panel.getByText(first, { exact: true }));
                expectPx(first + " label top", label.y, content.y + y);
                expectPx(first + " checkbox alignment", item.centerY, label.centerY + 0.5);
            } else {
                expectPx(first + " top", item.y, content.y + y);
            }
            buttons.forEach((rect, i) => {
                expectBox(controls[i], rect, {
                    x: frame.right - (controls.length - i) * (30 + 5), y: frame.y + 5, width: 30, height: 30,
                });
            });
        }, name + " settings geometry").toPass({ timeout: 10_000 });
    }
    await button("Close").click();
    await expect(dialog).toBeHidden();
});

test("a shortcut changed in the library takes effect in the open reader", async ({ desktop }) => {
    const { library } = desktop;
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    const text = reader.getByRole("tab", { name: "Text", exact: true });
    await reader.keyboard.press("Control+t");
    await expect(reader.getByRole("heading", { name: "toolbar" })).toBeFocused();
    await reader.keyboard.press("Control+s");
    await expect(text).toBeVisible();
    await reader.keyboard.press("Escape");
    await expect(text).toBeHidden();

    const win = await desktop.app.browserWindow(library);
    await win.evaluate(window => window.show());
    await library.bringToFront();
    await library.getByRole("button", { name: "Application Settings" }).click();
    const dialog = library.getByRole("dialog");
    await dialog.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    await dialog.getByPlaceholder("Type to search a shortcut").fill("Focus on Reader Settings");
    const edit = dialog.getByRole("button", { name: /^Edit \(Focus on Reader Settings\)/ });
    await edit.click();
    await dialog.locator("input[size='1']").press("Control+F8");
    await dialog.getByRole("button", { name: /^Save \(Focus on Reader Settings\)/ }).click();
    await expect(edit).toHaveAttribute("aria-label", /F8/);
    await library.keyboard.press("Escape");
    await reader.bringToFront();
    await reader.keyboard.press("Control+F8");
    await expect(text).toBeVisible();
    await reader.keyboard.press("Escape");
    await expect(text).toBeHidden();
    await reader.keyboard.press("Control+s");
    await reader.keyboard.press("Control+n");
    await expect(reader.getByRole("tab", { name: "Table of Contents" })).toBeVisible();
    await expect(text).toBeHidden();
});

test("keyboard users can inspect position, switch navigation panels and follow landmarks", async ({ desktop }) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    await expectPositionAnnouncement(reader, "Preface");
    await reader.keyboard.press("Control+Shift+i");
    const info = reader.getByRole("dialog");
    await expect(info.getByRole("heading", { name: "Progression" })).toBeFocused();
    await expect(info).toContainText("Preface");
    await reader.keyboard.press("Escape");
    await expect(info).toBeHidden();
    await reader.keyboard.press("Control+i");
    await expect(info).toContainText("Matt Garrish");
    await info.getByRole("button", { name: "Enlarge cover image" }).click();
    const cover = reader.getByRole("dialog", { name: "cover image" });
    await expect(cover.getByRole("img").first()).toBeVisible();
    await reader.keyboard.press("Escape");
    await expect(cover).toBeHidden();
    await reader.keyboard.press("Escape");
    await expect(info).toBeHidden();
    for (const [key, name] of [["b", "Bookmarks"], ["a", "Annotations"], ["f", "Search"], ["n", "Table of Contents"]]) {
        await reader.keyboard.press("Control+Shift+" + key);
        const selected = reader.getByRole("tab", { name, exact: true, selected: true });
        await expect(selected).toBeVisible();
        await reader.keyboard.press("Escape");
        await expect(selected).toBeHidden();
    }
    await reader.keyboard.press("Control+PageDown");
    await desktop.waitForChapter("pr01s02.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 5/21");
    await reader.keyboard.press("Control+PageUp");
    await desktop.waitForChapter("pr01.xhtml");
    await reader.keyboard.press("Control+n");
    await reader.getByRole("tab", { name: "Landmarks" }).click();
    await reader.getByRole("tabpanel", { name: "Landmarks" }).locator("a[data-href]").filter({ hasText: "cover" }).press("Enter");
    await expect(reader.locator("webview[src*='cover']")).toBeVisible();
});

test("reader search stays below the toolbar and keeps result navigation aligned", { tag: "@layout" }, async ({ desktop }) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    await desktop.resize(reader, 1100, 700);
    await reader.getByRole("button", { name: "Search publication" }).click();
    const search = reader.getByRole("searchbox");
    const bar = reader.locator(".picker_container").filter({ has: search });
    for (const [width, query, result] of [[1100, "no-such-phrase-424242", /no matches/], [900, "image", /^\d+ matches$/]] as const) {
        await desktop.resize(reader, width, 700);
        await search.fill(query);
        await search.press("Enter");
        const total = bar.getByRole("button", { name: result });
        await expect(total).toBeVisible();
        await expect(async () => {
            const [toolbar, strip, form, input, find, count, previous, next] = await Promise.all([
                box(reader.getByRole("navigation", { name: "toolbar" })), box(bar), box(bar.getByRole("search")), box(search),
                box(bar.getByRole("button", { name: "Find", exact: true })), box(total),
                box(bar.getByRole("button", { name: "Previous", exact: true })),
                box(bar.getByRole("button", { name: "Next", exact: true })),
            ]);
            expectBox("Search strip", strip, { x: 0, y: toolbar.bottom, width, height: 50 });
            expectPx("Search field center", form.centerY, strip.y + 24);
            expectPx("Find icon center", find.centerY, input.centerY);
            expectPx("Search input left inset", input.x - form.x, 3);
            expectPx("Find right inset", form.right - find.right, 3);
            expect(input.right).toBeLessThanOrEqual(find.x);
            expectPx("Count center", count.centerY, form.centerY);
            expectPx("Previous gap", previous.x - count.right, 10);
            expectBox("Next match", next, { x: previous.right + 10, y: previous.y, width: 30, height: 30 });
            expect(next.right).toBeLessThanOrEqual(strip.right);
        }).toPass({ timeout: 10_000 });
    }

    await bar.getByRole("button", { name: /^\d+ matches$/ }).click();
    const panel = reader.getByRole("tabpanel", { name: "Search" });
    const page = panel.getByRole("combobox", { name: "Page" });
    for (const [index, adjacent, outer] of [["0", "Next", "Last"], ["1", "Previous", "First"]]) {
        await expect(page).toHaveValue(index);
        await page.scrollIntoViewIfNeeded();
        await expect(async () => {
            const [select, step, end] = await Promise.all([
                box(page), box(panel.getByRole("button", { name: adjacent, exact: true })),
                box(panel.getByRole("button", { name: outer, exact: true })),
            ]);
            const forward = index === "0";
            expectPx("Result page width", select.width, 160);
            expectPx("Step to page selector", forward ? step.x - select.right : select.x - step.right, 10);
            expectPx("Step to end button", forward ? end.x - step.right : step.x - end.right, 10);
            expectPx("Step baseline", step.bottom, select.bottom);
            expectPx("End baseline", end.bottom, select.bottom);
        }).toPass({ timeout: 10_000 });
        await panel.getByRole("button", { name: adjacent, exact: true }).click();
    }
    await expect(page).toHaveValue("0");
});

test("search across chapters, paginate results and navigate back to a match", async ({ desktop }) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    await reader.getByRole("button", { name: "Search publication" }).click();
    const input = reader.getByRole("searchbox");
    await input.fill("no-such-phrase-424242");
    await input.press("Enter");
    await expect(reader.getByRole("button", { name: "no matches" })).toBeDisabled();
    await input.fill("image");
    await reader.getByRole("button", { name: "Find", exact: true }).click();
    const matches = reader.getByRole("button", { name: /^\d+ matches$/ });
    await expect(matches).toBeEnabled();
    await reader.getByRole("button", { name: "Next", exact: true }).click();
    await reader.getByRole("button", { name: "Previous", exact: true }).click();
    await matches.click();
    const panel = reader.getByRole("tabpanel", { name: "Search" });
    const page = panel.getByRole("combobox", { name: "Page" });
    await expect(page).toHaveValue("0");
    await expect(panel.locator("a[data-href]")).toHaveCount(10);
    await panel.getByRole("button", { name: "Next", exact: true }).click();
    await expect(page).toHaveValue("1");
    await panel.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(page).toHaveValue("0");
    await panel.getByRole("button", { name: "Last", exact: true }).click();
    await expect(panel.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
    await panel.getByRole("button", { name: "First", exact: true }).click();
    await page.selectOption("1");
    await expect(panel).toContainText("11 ... 20");
    const result = panel.locator("a[data-href]").first();
    const chapter = await result.getAttribute("data-href");
    await result.press("Enter");
    await expect(panel).toBeHidden();
    await desktop.waitForChapter(chapter);
    await reader.keyboard.press("Control+Home");
    await desktop.waitForChapter("spi-ad.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 1/21");
    await reader.getByRole("button", { name: "Jump back in navigation history" }).click();
    await desktop.waitForChapter(chapter);
    await expect(reader.getByRole("button", { name: "Jump forward in navigation history" })).toBeEnabled();
    await reader.getByRole("button", { name: "Jump forward in navigation history" }).click();
    await desktop.waitForChapter("spi-ad.xhtml");
});

test("Zen mode reclaims the toolbar and footer space and restores the reading area", { tag: "@layout" }, async ({ desktop }) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    const main = reader.locator("#main");
    const viewport = reader.locator("#publication_viewport");
    const exit = reader.getByRole("button", { name: "Exit Zen mode" });
    const track = reader.locator("#track_reading");
    for (const [width, height] of [[1100, 700], [800, 640]]) {
        await desktop.resize(reader, width, height);
        const original = await box(viewport);
        await reader.getByRole("button", { name: "Zen mode", exact: true }).click();
        await expect(track).toBeHidden();
        await expect(async () => {
            expectBox("Zen surface", await box(main), { x: 0, y: 0, width, height });
            expectBox("Zen viewport", await box(viewport), { x: 50, y: 75, width: width - 100, height: height - 150 });
            expectBox("Zen exit", await box(exit), { x: width - 50, y: 12, width: 25, height: 25 });
        }).toPass({ timeout: 10_000 });
        await exit.click();
        await expect(track).toBeVisible();
        await expect(async () => {
            const restored = await box(main);
            expectBox("Restored reading area", await box(viewport), original);
            expectPx("Space for toolbar", restored.y, 70);
            expectPx("Space for footer", height - restored.bottom, 44);
        }).toPass({ timeout: 10_000 });
    }
});

test("fullscreen moves history off the screen edge and restores the footer on exit", { tag: "@layout" }, async ({ desktop }, info) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    await desktop.resize(reader, 960, 680);
    const win = await desktop.app.browserWindow(reader);
    const fullscreen = () => win.evaluate(window => window.isFullScreen());
    const history = reader.getByRole("navigation", { name: "Navigation history" });
    const back = history.getByRole("button", { name: "Jump back in navigation history" });
    const forward = history.getByRole("button", { name: "Jump forward in navigation history" });
    const track = reader.locator("#track_reading");
    await expect(track).toBeVisible();
    await reader.mouse.move(0, 0);
    await reader.keyboard.press("Control+t");
    const original = await history.screenshot({ animations: "disabled" });
    for (const expanded of [true, false]) {
        await reader.keyboard.press("Control+F11");
        await expect.poll(fullscreen).toBe(expanded);
        await reader.keyboard.press("Control+t");
        await expect(track).toBeVisible({ visible: !expanded });
        await expect(async () => {
            const [width, height] = await reader.evaluate(() => [innerWidth, innerHeight]);
            if (!expanded) expect([width, height]).toEqual([960, 680]);
            const [prev, next, toolbar] = await Promise.all([
                box(back), box(forward), box(reader.getByRole("navigation", { name: "toolbar" })),
            ]);
            expectBox("Toolbar follows the window", toolbar, { x: 0, y: 0, width, height: 70 });
            expectBox("History back", prev, {
                x: expanded ? 40 : 20, y: height - (expanded ? 52 : 37), width: 30, height: 30,
            });
            expectBox("History forward", next, { x: prev.right + 20, y: prev.y, width: 30, height: 30 });
        }).toPass({ timeout: 10_000 });
    }
    await expectRestoredPixels(info, history, original);
});

test("Zen mode and fullscreen preserve the chapter and restore reader controls", async ({ desktop }) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    const win = await desktop.app.browserWindow(reader);
    const fullScreen = () => win.evaluate(window => window.isFullScreen());
    const toolbar = reader.getByRole("navigation", { name: "toolbar" });
    const zen = reader.getByRole("button", { name: "Zen mode", exact: true });
    const exit = reader.getByRole("button", { name: "Exit Zen mode" });
    await reader.keyboard.press("Control+Shift+F11");
    await expect(exit).toBeVisible();
    await expect(toolbar).toBeHidden();
    await exit.click();
    await expect(zen).toBeVisible();
    await zen.click();
    await expect(exit).toBeVisible();
    await reader.keyboard.press("Control+Shift+F11");
    await expect(toolbar).toBeVisible();
    await reader.keyboard.press("Control+F11");
    await expect.poll(fullScreen).toBe(true);
    await reader.mouse.move(10, 10);
    await reader.mouse.move(20, 10);
    const root = reader.locator("html");
    await expect(root).toHaveCSS("cursor", /none$/);
    await reader.keyboard.press("Control+t");
    await expect(root).not.toHaveCSS("cursor", /none$/);
    await expect(toolbar).toBeVisible();
    await expect(reader.getByRole("heading", { name: "toolbar" })).toBeFocused();
    await reader.keyboard.press("Control+F11");
    await expect.poll(fullScreen).toBe(false);
    await reader.keyboard.press("Control+Shift+F10");
    await expect(reader.locator("webview[src*='/pr01.xhtml']")).toBeFocused();
    await reader.keyboard.press("Control+w");
    await expect.poll(() => reader.isClosed()).toBe(true);
    await expect(desktop.library.getByRole("main")).toBeVisible();
});

test("text, spacing, appearance and advanced settings persist through panel changes", async ({ desktop }) => {
    await desktop.importBook(sample);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    await desktop.resize(reader, 1100, 700);
    const button = (name: string) => reader.getByRole("button", { name, exact: true });
    const tab = (name: string) => reader.getByRole("tab", { name, exact: true });
    const radio = (name: string) => reader.getByRole("radio", { name, exact: true });
    await button("Reader settings").click();
    await tab("Text").click();
    const font = reader.getByRole("region", { name: "Font", exact: true });
    await button("Increase font size").click();
    await expect(font).toContainText("112.5%");
    await button("Reduce font size").click();
    await expect(font).toContainText(/100(?:\.0)?%/);
    await button("Increase font size").click();
    await expect(font).toContainText("112.5%");
    await button("Reset Font size").click();
    await expect(font).toContainText(/100(?:\.0)?%/);
    const family = reader.getByRole("combobox", { name: "Family" });
    await family.fill("  My; Custom <Font>  ");
    await family.press("Enter");
    await expect(family).toHaveAttribute("placeholder", "My Custom Font");
    await button("Show suggestions Family").click();
    await reader.getByRole("option", { name: "Original font" }).click();
    await expect(family).toHaveValue("Original font");
    for (const name of ["Justify", "Left", "Accessible", "Tight", "Balanced", "Loose"]) {
        await radio(name).press("Space");
        await expect(radio(name)).toBeChecked();
    }
    await button("Custom spacing options").click();
    for (const setting of ["Margin", "Word spacing", "Letter spacing", "Paragraph spacing", "Line spacing"]) {
        await button("Increase " + setting).click();
        await expect(button("Decrease " + setting)).toBeEnabled();
        await button("Decrease " + setting).click();
        await button("Increase " + setting).click();
        await button("Reset " + setting).click();
        await expect(button("Reset " + setting)).toBeDisabled();
    }
    await tab("Display").click();
    for (const name of ["Night", "Sepia", "2 cols", "1 col", "Scrollable"]) {
        await radio(name).press("Space");
        await expect(radio(name)).toBeChecked();
    }
    await tab("Advanced").click();
    for (const name of ["Reduce motion", "Show page breaks in margin", "Disable popup footnotes",
        "Disable visual navigation indicators", "Hide Japanese Ruby", "Disable Right-To-Left UI"]) {
        const setting = reader.getByRole("checkbox", { name, exact: true });
        await setting.press("Space");
        await expect(setting).toBeChecked();
    }
    await button("Dock panel to the right").click();
    const panel = reader.getByRole("region", { name: "Reader settings", exact: true });
    await expect(panel).toBeVisible();
    await expect.poll(async () => (await panel.boundingBox())?.x).toBeGreaterThan(500);
    await button("Dock panel to the left").click();
    await expect.poll(async () => (await panel.boundingBox())?.x).toBeLessThan(50);
    await button("Show panel as a modal popup").click();
    await tab("Display").click();
    await expect(radio("Sepia")).toBeChecked();
    await expect(radio("Scrollable")).toBeChecked();
    await reader.keyboard.press("Escape");
    await expect(reader.locator("webview[src*='/pr01.xhtml']")).toBeVisible();
});
