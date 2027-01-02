import { expect, type Locator, type Page } from "@playwright/test";
import { copyFile } from "node:fs/promises";
import { resolve } from "node:path";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { test as base } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

const test = base.extend<{ pdf: Page }>({
    pdf: async ({ desktop }, use, info) => {
        const file = info.outputPath("Reader tools.pdf");
        await writeSelectionPublication(file, "pdf");
        await desktop.importBook(file);
        const reader = await desktop.openBook("Reader tools");
        await desktop.resize(reader, 1100, 720);
        await expect.poll(() => guest(reader, "document.querySelector('.textLayer span')?.textContent")).toBe("Alpha");
        await use(reader);
    },
});

function guest(reader: Page, script: string) {
    return reader.locator("webview[src*='/web/viewer.html']").evaluate((view, js) =>
        (view as Electron.WebviewTag).executeJavaScript(js), script);
}

function currentPage(reader: Page) {
    return guest(reader, "document.elementFromPoint(innerWidth/2, innerHeight/2)?.closest('.page')?.dataset.pageNumber");
}

test("PDF canvas and selectable text keep their positions through fit, width and resize", { tag: "@layout" }, async ({ pdf, desktop }) => {
    const zoom = pdf.getByRole("checkbox", { name: "Page fit or width" });
    const view = pdf.locator("webview[src*='/web/viewer.html']");
    async function checkPage(width: number, height: number, mode: "fit" | "width") {
        await expect(async () => {
            const host = await box(view);
            expectBox("PDF webview", host, { x: 0, y: 70, width, height: height - 70 - 44 });
            const page = await guest(pdf, `(() => {
                const port = document.getElementById("viewerContainer");
                const sheet = document.querySelector('.page[data-page-number="1"]');
                const canvas = sheet?.querySelector(".canvasWrapper canvas:not(.detailView)");
                const word = sheet?.querySelector(".textLayer span");
                if (!canvas || word?.textContent !== "Alpha") return;
                const style = getComputedStyle(sheet);
                const rect = canvas.getBoundingClientRect();
                return {
                    canvas: rect.toJSON(), wordX: word.getBoundingClientRect().left,
                    port: port.getBoundingClientRect().toJSON(), scrollTop: port.scrollTop,
                    width: port.clientWidth, height: port.clientHeight, overflow: port.scrollWidth - port.clientWidth,
                    roundX: parseFloat(style.getPropertyValue("--scale-round-x")),
                    roundY: parseFloat(style.getPropertyValue("--scale-round-y")),
                };
            })()`);
            expect(page, "First page canvas and text layer").toBeTruthy();
            expectBox("PDF.js viewport", page.port, { x: 0, y: 0, width: host.width, height: host.height });
            // PDF.js reserves 40px horizontally and 5px vertically. The fixture is 300 × 420 points.
            const scale = mode === "width" ? (page.width - 40) / 300 : (page.height - 5) / 420;
            const canvas = page.canvas;
            expectPx("Canvas width", canvas.width, 300 * scale, page.roundX);
            expectPx("Canvas height", canvas.height, 420 * scale, page.roundY);
            expectPx("Canvas center", canvas.x + canvas.width / 2, page.width / 2);
            expectPx("First page top inset", canvas.y + page.scrollTop, 10, 2);
            expectPx("Horizontal overflow", page.overflow, 0);
            expectPx("Alpha text origin", page.wordX - canvas.x, 20 * scale);
        }, `PDF page ${mode} at ${width}×${height}`).toPass({ timeout: 10_000 });
    }

    await checkPage(1100, 720, "fit");
    await zoom.press("Space");
    await checkPage(1100, 720, "width");
    await desktop.resize(pdf, 840, 700);
    await checkPage(840, 700, "width");
    await zoom.press("Space");
    await checkPage(840, 700, "fit");
});

async function openAnnotations(reader: Page) {
    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    await reader.getByRole("tab", { name: "Annotations", exact: true }).click();
    return reader.getByRole("tabpanel", { name: "Annotations" });
}

async function selectWord(reader: Page, page: number, word: string) {
    const text = `document.querySelector('.page[data-page-number="${page}"] .textLayer span')`;
    await expect.poll(() => guest(reader, text + "?.textContent")).toBe(word);
    const point = await guest(reader, `(() => {
        const rect = ${text}.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`);
    const box = await reader.locator("webview").boundingBox();
    await reader.mouse.dblclick(box.x + point.x, box.y + point.y);
    await expect.poll(() => guest(reader, "getSelection().toString().trim()")).toBe(word);
}

function highlight(reader: Page) {
    return guest(reader, `(() => {
        const mark = document.querySelector(".thorium-pdf-annotation-highlight");
        if (!mark) return;
        const text = mark.closest(".page").querySelector(".textLayer span");
        if (!text) return;
        const range = document.createRange();
        range.selectNodeContents(text);
        const word = range.getBoundingClientRect();
        const rect = mark.getBoundingClientRect();
        return {
            id: mark.dataset.annotationId,
            type: mark.dataset.drawType,
            page: mark.dataset.annotationPage,
            aligned: ["left", "right", "top", "bottom"].every(edge => Math.abs(word[edge] - rect[edge]) < 3),
            width: rect.width,
            x: rect.x + rect.width / 2,
            y: rect.y + rect.height / 2,
        };
    })()`);
}

async function saveNote(editor: Locator, text: string, style: string) {
    await editor.getByRole("textbox", { name: "Annotation note" }).fill(text);
    await editor.getByRole("radio", { name: "Highlight " + style }).press("Space");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
}

test("PDF strikethrough stays on the selected word's midline across zoom and resize", { tag: "@layout" }, async ({ pdf, desktop }) => {
    await selectWord(pdf, 1, "Alpha");
    await pdf.locator("#annotationLabel").click();
    const editor = pdf.getByRole("dialog", { name: "Annotation", exact: true });
    await saveNote(editor, "Check the first word", "Strikethrough");
    await expect(editor).toBeHidden();
    async function checkStrike(width: number, mode: "fit" | "width") {
        await expect(async () => {
            const result = await guest(pdf, `(() => {
                const port = document.getElementById("viewerContainer");
                const page = document.querySelector('.page[data-page-number="1"]');
                const line = page?.querySelector('.thorium-pdf-annotation-highlight[data-draw-type="strikethrough"]');
                const span = page?.querySelector(".textLayer span");
                if (!line || span?.textContent !== "Alpha") return;
                const range = document.createRange();
                range.selectNodeContents(span);
                return {
                    viewport: innerWidth, portWidth: port.clientWidth, pageWidth: page.clientWidth,
                    roundX: parseFloat(getComputedStyle(page).getPropertyValue("--scale-round-x")),
                    word: range.getBoundingClientRect().toJSON(), mark: line.getBoundingClientRect().toJSON(),
                    stroke: parseFloat(getComputedStyle(line).borderTopWidth),
                };
            })()`);
            expect(result?.viewport).toBe(width);
            if (mode === "width") expectPx("Zoomed page width", result.pageWidth, result.portWidth - 40, result.roundX);
            const { word, mark } = result;
            expectPx("Strike thickness", result.stroke, 2);
            expectPx("Strike start", mark.left, word.left);
            expectPx("Strike end", mark.right, word.right);
            // Text layer font metrics round separately from the stored PDF coordinates.
            expectPx("Strike through word center", mark.top, word.top + word.height / 2, 2);
        }, `PDF strike at ${width}px, page ${mode}`).toPass({ timeout: 10_000 });
    }

    await checkStrike(1100, "fit");
    await pdf.getByRole("checkbox", { name: "Page fit or width" }).press("Space");
    await checkStrike(1100, "width");
    await desktop.resize(pdf, 840, 700);
    await checkStrike(840, "width");
});

test("PDF annotations track text through zoom, editing, hiding and deletion", async ({ pdf }) => {
    const annotate = pdf.locator("#annotationLabel");
    const editor = pdf.getByRole("dialog", { name: "Annotation", exact: true });
    await annotate.click();
    await expect(pdf.getByRole("button", { name: "Copy notification" })).toContainText("Unable to create PDF annotation from this selection.");
    await expect(editor).toBeHidden();

    await selectWord(pdf, 1, "Alpha");
    await annotate.click();
    await expect(editor.locator("form p").first()).toHaveText("Alpha");
    await editor.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toBeHidden();
    expect(await highlight(pdf)).toBeFalsy();

    await selectWord(pdf, 1, "Alpha");
    await annotate.click();
    await saveNote(editor, "Original PDF note", "Outline");
    await expect(editor).toBeHidden();
    await expect.poll(() => highlight(pdf)).toMatchObject({ type: "outline", page: "1", aligned: true });
    const original = await highlight(pdf);
    await pdf.getByRole("checkbox", { name: "Page fit or width" }).press("Space");
    await expect.poll(async () => (await highlight(pdf))?.width).toBeGreaterThan(original.width * 1.5);
    await expect.poll(() => highlight(pdf)).toMatchObject({ id: original.id, aligned: true });

    const box = await pdf.locator("webview").boundingBox();
    const zoomed = await highlight(pdf);
    await pdf.mouse.click(box.x + zoomed.x, box.y + zoomed.y);
    const panel = pdf.getByRole("tabpanel", { name: "Annotations" });
    const card = panel.locator("ol > li");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("Original PDF note");
    await expect(card).toContainText("Page 1");
    await expect(card.getByRole("button", { name: "Go to the content (Alpha)" })).toHaveAttribute("aria-current", "true");
    await card.getByRole("button", { name: "Edit" }).click();
    await saveNote(card, "Revised PDF note", "Underline");
    await expect(card).toContainText("Revised PDF note");
    await expect.poll(() => highlight(pdf)).toMatchObject({ id: original.id, type: "underline" });

    await panel.getByRole("button", { name: "Annotation Options" }).click();
    const hide = pdf.getByRole("checkbox", { name: "Do not display" });
    await hide.press("Space");
    await expect(hide).toBeChecked();
    await expect.poll(() => highlight(pdf)).toBeFalsy();
    await hide.press("Space");
    await expect.poll(() => highlight(pdf)).toMatchObject({ id: original.id, aligned: true });
    await pdf.keyboard.press("Escape");
    await expect(hide).toBeHidden();
    await card.getByRole("button", { name: "Delete" }).click();
    await pdf.getByText("Delete", { exact: true }).click();
    await expect(card).toHaveCount(0);
    await expect.poll(() => highlight(pdf)).toBeFalsy();
});

async function enableInstantMarks(pdf: Page) {
    const panel = await openAnnotations(pdf);
    await panel.getByRole("button", { name: "Annotation Options" }).click();
    for (const name of [/Instant mode/, /Quick create/]) {
        const checkbox = pdf.getByRole("checkbox", { name });
        await checkbox.press("Space");
        await expect(checkbox).toBeChecked();
    }
    await pdf.keyboard.press("Escape");
    await expect(pdf.getByRole("checkbox", { name: /Instant mode/ })).toBeHidden();
    await pdf.keyboard.press("Escape");
    await expect(panel).toBeHidden();
}

async function quickMarkAlpha(pdf: Page) {
    await selectWord(pdf, 1, "Alpha");
    await pdf.keyboard.press("Alt+Shift+q");
    await expect.poll(() => highlight(pdf)).toMatchObject({ page: "1", aligned: true });
    await expect(pdf.getByRole("dialog", { name: "Annotation", exact: true })).toBeHidden();
    return highlight(pdf);
}

async function sortByProgression(panel: Locator) {
    const pdf = panel.page();
    await panel.getByRole("button", { name: "Sorting Options" }).click();
    await pdf.getByRole("option", { name: "progression" }).click();
    await pdf.keyboard.press("Escape");
    return panel.getByRole("button", { name: /Go to the content/ });
}

test("instant and quick PDF marks persist and navigate to their original pages", async ({ desktop, pdf }) => {
    await quickMarkAlpha(pdf);
    await enableInstantMarks(pdf);
    await pdf.keyboard.press("Control+Period");
    await expect.poll(() => currentPage(pdf)).toBe("2");
    await selectWord(pdf, 2, "Bravo");
    await expect.poll(() => guest(pdf, "document.querySelectorAll('.thorium-pdf-annotation-highlight').length")).toBe(2);
    await desktop.closeReader(pdf);
    const reopened = await desktop.openBook("Reader tools");
    const saved = await openAnnotations(reopened);
    await expect(saved.locator("ol > li")).toHaveCount(2);
    const notes = await sortByProgression(saved);
    await expect(notes).toHaveText(["Alpha", "Bravo"]);
    await notes.first().click();
    const flashing = () => guest(reopened, "!!document.querySelector('.page[data-page-number=\"1\"] [data-navigation-flash]')");
    await expect.poll(flashing).toBe(true);
    await expect(saved).toBeHidden();
    await expect.poll(() => currentPage(reopened)).toBe("1");
    await expect.poll(() => highlight(reopened)).toMatchObject({ page: "1", aligned: true });
    await expect.poll(flashing).toBe(false);
});

test("instant PDF marks reject a range dragged across pages and preserve same-page reading order", async ({ pdf }) => {
    await pdf.locator("webview").focus();
    await pdf.keyboard.press("Control+Period");
    await expect.poll(() => currentPage(pdf)).toBe("2");
    await expect.poll(() => guest(pdf, "document.querySelector('.page[data-page-number=\"2\"] .textLayer span')?.textContent")).toBe("Bravo");
    await pdf.keyboard.press("Control+Home");
    await expect.poll(() => currentPage(pdf)).toBe("1");
    await enableInstantMarks(pdf);
    await guest(pdf, `(() => {
        const text = n => document.querySelector('.page[data-page-number="' + n + '"] .textLayer span').firstChild;
        const selection = getSelection();
        document.addEventListener("selectionchange", () => selection.extend(text(2), 5), { once: true });
        selection.setBaseAndExtent(text(1), 0, text(1), 3);
    })()`);
    await expect(pdf.getByRole("button", { name: "Copy notification" })).toContainText("Unable to create PDF annotation from this selection.");
    expect(await highlight(pdf)).toBeFalsy();

    const selectAlpha = (from: number, to: number) => guest(pdf, `(() => {
        const text = document.querySelector('.page[data-page-number="1"] .textLayer span').firstChild;
        getSelection().setBaseAndExtent(text, ${from}, text, ${to});
    })()`);
    await selectAlpha(3, 5);
    await expect.poll(() => highlight(pdf)).toMatchObject({ page: "1" });
    // Keep the reversed range stable beyond the 250 ms debounce. Its quote and geometry are unchanged.
    await selectAlpha(5, 3);
    await guest(pdf, "new Promise(resolve => setTimeout(resolve, 350))");
    await selectAlpha(0, 3);
    await expect.poll(() => guest(pdf, "document.querySelectorAll('.thorium-pdf-annotation-highlight').length")).toBe(2);
    const panel = await openAnnotations(pdf);
    await expect(await sortByProgression(panel)).toHaveText(["Alp", "ha"]);
});

test("dragging across a PDF mark selects text while Shift-click edits its style", async ({ pdf }) => {
    const mark = await quickMarkAlpha(pdf);
    const box = await pdf.locator("webview").boundingBox();
    const x = box.x + mark.x;
    const y = box.y + mark.y;
    await guest(pdf, "getSelection().removeAllRanges()");
    expect(await guest(pdf, `!!document.elementFromPoint(${mark.x}, ${mark.y})?.closest(".textLayer")`)).toBe(true);
    await pdf.mouse.move(x - mark.width * 0.4, y);
    await pdf.mouse.down();
    await pdf.mouse.move(x + mark.width * 0.4, y, { steps: 6 });
    await pdf.mouse.up();
    await expect.poll(() => guest(pdf, "getSelection().toString().trim()")).toContain("lp");
    await pdf.mouse.move(x, y);
    const panel = pdf.getByRole("tabpanel", { name: "Annotations" });
    await expect(panel).toBeHidden();

    await pdf.keyboard.down("Shift");
    await pdf.mouse.click(x, y);
    await pdf.keyboard.up("Shift");
    const card = panel.locator("ol > li");
    await expect(card).toHaveCount(1);
    await saveNote(card, "Check this word", "Strikethrough");
    await expect(card).toContainText("Check this word");
    await expect.poll(() => highlight(pdf)).toMatchObject({ id: mark.id, type: "strikethrough" });
    await expect.poll(() => guest(pdf, `(() => {
        const el = document.querySelector(".thorium-pdf-annotation-highlight");
        const style = getComputedStyle(el);
        const range = document.createRange();
        range.selectNodeContents(el.closest(".page").querySelector(".textLayer span"));
        const text = range.getBoundingClientRect();
        return style.borderTopStyle === "solid" && Math.abs(el.getBoundingClientRect().top - text.y - text.height / 2) < 3;
    })()`)).toBe(true);
});

test("hidden PDF notes remain navigable after page turns and resizing", async ({ pdf, desktop }) => {
    const mark = await quickMarkAlpha(pdf);
    const box = await pdf.locator("webview").boundingBox();
    const panel = await openAnnotations(pdf);
    const options = panel.getByRole("button", { name: "Annotation Options" });
    const hide = pdf.getByRole("checkbox", { name: "Do not display" });
    await options.click();
    await hide.press("Space");
    await expect.poll(() => highlight(pdf)).toBeFalsy();
    await pdf.keyboard.press("Escape");
    await expect(hide).toBeHidden();
    await pdf.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await pdf.mouse.click(box.x + mark.x, box.y + mark.y);
    await expect(panel).toBeHidden();
    await pdf.keyboard.press("Control+End");
    await expect.poll(() => currentPage(pdf)).toBe("3");
    await desktop.resize(pdf, 860, 680);
    await openAnnotations(pdf);
    await panel.getByRole("button", { name: "Go to the content (Alpha)" }).click();
    await expect(panel).toBeHidden();
    await expect.poll(() => currentPage(pdf)).toBe("1");
    await expect.poll(() => highlight(pdf)).toBeFalsy();
    await openAnnotations(pdf);
    await options.click();
    await expect(hide).toBeChecked();
    await hide.press("Space");
    await expect.poll(() => highlight(pdf)).toMatchObject({ id: mark.id, page: "1", aligned: true });
});

test("zoom shortcuts in a focused PDF change the interface and preserve the document fit mode", async ({ pdf, desktop }) => {
    const win = await desktop.app.browserWindow(pdf);
    await pdf.locator("webview[src*='/web/viewer.html']").click();
    const mac = process.platform === "darwin";
    for (const [code, keyCode, percent] of [["Equal", 187, 110], ["Minus", 189, 100], ["Minus", 189, 90], ["Digit0", 48, 100]] as const) {
        const init = { code, keyCode, ctrlKey: !mac, metaKey: mac, shiftKey: code === "Digit0" && !mac };
        // PDF.js uses keyCode and listens on window after the guest's document capture listener.
        await guest(pdf, `for (const type of ["keydown", "keyup"]) {
            document.querySelector(".textLayer span").dispatchEvent(new KeyboardEvent(type, {
                ...${JSON.stringify(init)}, bubbles: true, cancelable: true,
            }));
        }`);
        await expect.poll(() => win.evaluate(window => Math.round(window.webContents.getZoomFactor() * 100))).toBe(percent);
        await expect.poll(() => guest(pdf, "window.PDFViewerApplication.pdfViewer.currentScaleValue")).toBe("page-fit");
    }
});

test("the PDF guest forwards keyboard shortcuts and returns focus to the document", async ({ pdf }) => {
    const view = pdf.locator("webview[src*='/web/viewer.html']");
    await view.click();
    // Playwright's page keyboard targets the host window. Start this shortcut in the embedded PDF document.
    await guest(pdf, `for (const [type, code, key] of [
        ["keydown", "ControlLeft", "Control"], ["keydown", "KeyF", "f"],
        ["keyup", "KeyF", "f"], ["keyup", "ControlLeft", "Control"],
    ]) {
        document.querySelector(".textLayer span").dispatchEvent(new KeyboardEvent(type, {
            code, key, ctrlKey: code !== "ControlLeft" || type === "keydown", bubbles: true, cancelable: true,
        }));
    }`);
    const search = pdf.getByRole("searchbox");
    await expect(search).toBeFocused();
    await expect.poll(() => guest(pdf, "document.documentElement.classList.contains('ROOT_CLASS_KEYBOARD_INTERACT')")).toBe(true);
    await pdf.keyboard.press("Escape");
    await expect(search).toBeHidden();
    await view.click();
    await expect.poll(() => guest(pdf, "document.documentElement.classList.contains('ROOT_CLASS_KEYBOARD_INTERACT')")).toBe(false);
    await pdf.keyboard.press("Control+End");
    await expect.poll(() => currentPage(pdf)).toBe("3");
});

test("PDF print thumbnails and page numbers close the gap when a page is excluded", { tag: "@layout" }, async ({ pdf }) => {
    await pdf.getByRole("button", { name: "Print", exact: true }).click();
    const dialog = pdf.getByRole("dialog", { name: "Selection of printable pages" });
    const preview = dialog.getByRole("region", { name: "Preview" });
    const range = dialog.getByRole("textbox", { name: "Pages" });
    await expect(range).toHaveValue("1-3");
    for (const pages of [[1, 2, 3], [1, 3]]) {
        if (pages.length === 2) await range.fill("1;3");
        await expect(preview.getByRole("img")).toHaveCount(pages.length);
        await expect(async () => {
            const [frame, strip, cancel, print] = await Promise.all([
                box(dialog), box(preview), box(dialog.getByRole("button", { name: "Cancel" })),
                box(dialog.getByRole("button", { name: "Print", exact: true })),
            ]);
            expectPx("Print dialog center X", frame.centerX, 550);
            expectPx("Print dialog center Y", frame.centerY, 360);
            expectPx("Preview left inset", strip.x - frame.x, 36);
            expectPx("Preview right inset", frame.right - strip.right, 36);
            expectPx("Print button right inset", frame.right - print.right, 21);
            expectPx("Print button gap", print.x - cancel.right, 5);
            expectPx("Print button alignment", print.centerY, cancel.centerY);
            for (const [index, page] of pages.entries()) {
                const image = await box(preview.getByRole("img", { name: "Page " + page, exact: true }));
                const number = await box(preview.getByText(String(page), { exact: true }));
                expectBox("Thumbnail " + page, image, { x: strip.x + 1 + index * 155, y: strip.y + 1, width: 145, height: 200 });
                expectPx("Page number center", number.centerX, image.centerX);
                expectPx("Page number bottom inset", image.bottom - number.bottom, 10);
            }
        }).toPass({ timeout: 10_000 });
    }
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
});

test("PDF print preview normalizes ranges, rejects empty output and can be cancelled", async ({ pdf }) => {
    // Exercise the standalone renderer used by PDF.js builds without a sidebar.
    await guest(pdf, "window.PDFViewerApplication.pdfThumbnailViewer = undefined");
    await pdf.getByRole("button", { name: "Print", exact: true }).click();
    const dialog = pdf.getByRole("dialog", { name: "Selection of printable pages" });
    const range = dialog.getByRole("textbox", { name: "Pages" });
    const preview = dialog.getByRole("region", { name: "Preview" });
    const print = dialog.getByRole("button", { name: "Print", exact: true });
    await expect(range).toHaveValue("1-3");
    await expect(preview.getByRole("img")).toHaveCount(3);
    await expect.poll(() => preview.getByRole("img").evaluateAll(images =>
        images.length === 3 && images.every(img => img instanceof HTMLImageElement && img.naturalWidth > 0 && img.naturalWidth <= 145))).toBe(true);
    await dialog.getByRole("button", { name: "How to select a range of pages to print" }).click();
    await expect(dialog.getByText("Page selector syntax:")).toBeVisible();
    await range.fill("4-8;bad;3-2");
    await expect(print).toBeDisabled();
    await expect(preview.getByRole("img")).toHaveCount(0);
    await range.fill("3-;1;-1;3");
    await expect(print).toBeEnabled();
    await expect(dialog.locator("#pages-to-print")).toHaveText("1, 3 (2)");
    await expect(preview.getByRole("img")).toHaveCount(2);
    await expect(preview.getByRole("img", { name: "Page 1" })).toBeVisible();
    await expect(preview.getByRole("img", { name: "Page 3" })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(pdf.getByRole("button", { name: "Print", exact: true })).toBeFocused();
});

base("keyboard navigation loads the correct PDF thumbnails in a long print preview", async ({ desktop }, info) => {
    const file = info.outputPath("Long preview.pdf");
    await copyFile(resolve(__dirname, "../../node_modules/pdf.js/build/gh-pages/web/compressed.tracemonkey-pldi-09.pdf"), file);
    await desktop.importBook(file);
    const reader = await desktop.openBook("Long preview");
    await desktop.resize(reader, 960, 720);
    await expect.poll(() => guest(reader, "document.querySelectorAll('.page[data-page-number]').length")).toBe(14);
    await reader.getByRole("button", { name: "Print", exact: true }).click();
    const preview = reader.getByRole("region", { name: "Preview" });
    const first = preview.getByRole("img", { name: "Page 1", exact: true });
    const last = preview.getByRole("img", { name: "Page 14", exact: true });
    await expect(first).toBeInViewport();
    await preview.press("PageDown");
    await expect(first).not.toBeInViewport();
    await preview.press("End");
    await expect(last).toBeInViewport();
    await expect.poll(() => last.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await preview.press("PageUp");
    await expect(last).not.toBeInViewport();
    await preview.press("Home");
    await expect(first).toBeInViewport();
    await reader.keyboard.press("Escape");
    await expect(preview).toBeHidden();
});

test("PDF facing pages share a gutter and the unpaired page stays centered when parity changes", { tag: "@layout" }, async ({ pdf }) => {
    await pdf.getByRole("button", { name: "Reader settings" }).click();
    await pdf.getByRole("tab", { name: "Display", exact: true }).click();
    await pdf.getByRole("radio", { name: "2 cols", exact: true }).press("Space");
    const even = pdf.getByRole("checkbox", { name: /Page spreads/ });
    for (const firstPageAlone of [false, true]) {
        if (firstPageAlone) await even.press("Space");
        await expect(even).toBeChecked({ checked: firstPageAlone });
        await expect(async () => {
            const pages = await guest(pdf, `Array.from(document.querySelectorAll(".spread .page[data-page-number]"), page => {
                const rect = page.getBoundingClientRect();
                const spread = page.closest(".spread").getBoundingClientRect();
                return {
                    left: rect.left + page.clientLeft, right: rect.right - page.clientLeft, top: rect.top,
                    width: page.clientWidth, height: page.clientHeight, center: spread.left + spread.width / 2,
                };
            })`);
            expect(pages).toHaveLength(3);
            const [left, right, single] = firstPageAlone ? [pages[1], pages[2], pages[0]] : pages;
            expectPx("Facing page top", left.top, right.top);
            expectPx("Facing page width", left.width, right.width);
            expectPx("Facing page height", left.height, right.height);
            // Two 9px PDF.js page borders overlap by 3.5px on each side.
            expectPx("Gutter", right.left - left.right, 11);
            expectPx("Spread center", (left.left + right.right) / 2, left.center);
            expectPx("Single page center", (single.left + single.right) / 2, single.center);
            expectPx("Single page scale", single.width, left.width);
        }).toPass({ timeout: 10_000 });
    }
    await pdf.keyboard.press("Escape");
});

test("nested PDF outlines navigate to the correct pages and spreads respect even and odd settings", async ({ pdf }) => {
    const navigation = pdf.getByRole("button", { name: "Navigation", exact: true });
    const contents = pdf.getByRole("tab", { name: "Table of Contents" });
    for (const [chapter, page] of [["Closing", "3"], ["Middle", "2"], ["Opening", "1"]]) {
        await navigation.click();
        await contents.click();
        await pdf.getByText(chapter, { exact: true }).click();
        await expect(contents).toBeHidden();
        await expect.poll(() => currentPage(pdf)).toBe(page);
    }

    await pdf.getByRole("button", { name: "Reader settings" }).click();
    await pdf.getByRole("tab", { name: "Display", exact: true }).click();
    const two = pdf.getByRole("radio", { name: "2 cols", exact: true });
    await two.press("Space");
    await expect(two).toBeChecked();
    const spreads = () => guest(pdf, `Array.from(document.querySelectorAll(".spread"), spread =>
        Array.from(spread.querySelectorAll(".page[data-page-number]"), page => page.dataset.pageNumber))`);
    await expect.poll(spreads).toEqual([["1", "2"], ["3"]]);
    const even = pdf.getByRole("checkbox", { name: /Page spreads/ });
    await even.press("Space");
    await expect(even).toBeChecked();
    await expect.poll(spreads).toEqual([["1"], ["2", "3"]]);
    await pdf.keyboard.press("Escape");
    await expect(two).toBeHidden();
});

test("PDF search cycles across pages and clears highlights on close", async ({ pdf }) => {
    await pdf.getByRole("button", { name: "Search publication" }).click();
    const search = pdf.getByRole("searchbox", { name: "Search publication" });
    await search.fill("a");
    await search.press("Enter");
    await expect(pdf.getByRole("button", { name: "4 matches" })).toBeEnabled();
    const selected = () => guest(pdf, "document.querySelector('.textLayer .highlight.selected')?.closest('.page')?.dataset.pageNumber");
    await expect.poll(selected).toBe("1");
    await pdf.getByRole("button", { name: "Previous", exact: true }).click();
    await expect.poll(selected).toBe("3");
    await pdf.getByRole("button", { name: "Next", exact: true }).click();
    await expect.poll(selected).toBe("1");
    await search.fill("not present");
    await search.press("Enter");
    await expect(pdf.getByRole("button", { name: "no matches" })).toBeDisabled();
    await search.fill("bravo");
    await search.press("Enter");
    await expect.poll(selected).toBe("2");
    await pdf.keyboard.press("Escape");
    await expect(search).toBeHidden();
    await expect.poll(() => guest(pdf, "document.querySelectorAll('.textLayer .highlight').length")).toBe(0);
});

test("copy accepts a selection across PDF pages but annotation requires a single page", async ({ pdf, desktop }) => {
    await pdf.locator("webview").focus();
    for (const [shortcut, page] of [["Control+End", "3"], ["Control+Comma", "2"], ["Control+Home", "1"]]) {
        await pdf.keyboard.press(shortcut);
        await expect.poll(() => currentPage(pdf)).toBe(page);
    }

    await expect.poll(() => guest(pdf, "document.querySelector('.page[data-page-number=\"2\"] .textLayer span')?.textContent")).toBe("Bravo");
    // Keep the main-process copy path, replacing only the final write to the system clipboard.
    const clipboard = await desktop.app.evaluateHandle(({ clipboard }) => {
        let copied = "";
        clipboard.writeText = async text => { copied = text; };
        return () => copied;
    });
    await guest(pdf, `(() => {
        const text = n => document.querySelector('.page[data-page-number="' + n + '"] .textLayer span').firstChild;
        getSelection().setBaseAndExtent(text(1), 0, text(2), text(2).length);
        text(1).dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true }));
    })()`);
    await expect.poll(() => clipboard.evaluate(read => read())).toMatch(/Alpha\s*Bravo/);
    await clipboard.dispose();
    await pdf.locator("#annotationLabel").click();
    await expect(pdf.getByRole("button", { name: "Copy notification" })).toContainText("Unable to create PDF annotation from this selection.");
    await expect(pdf.getByRole("dialog", { name: "Annotation", exact: true })).toBeHidden();
    const panel = await openAnnotations(pdf);
    await expect(panel.locator("ol > li")).toHaveCount(0);
});
