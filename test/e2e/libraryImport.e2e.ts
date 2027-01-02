import { expect, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { test } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

// Chromium must supply file-backed objects so Electron can resolve paths via webUtils.getPathForFile.
async function dropFiles(library: Page, files: string[]) {
    const session = await library.context().newCDPSession(library);
    try {
        const { x, y } = await library.getByRole("main").evaluate(el => {
            const rect = el.getBoundingClientRect();
            return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        });
        for (const type of ["dragEnter", "dragOver", "drop"] as const) {
            await session.send("Input.dispatchDragEvent", { type, x, y, data: { files, items: [], dragOperationsMask: 1 } });
        }
    } finally {
        await session.detach();
    }
}

test("import notifications stack above the lower left corner and close the gap on dismissal", { tag: "@layout" }, async ({ desktop }, info) => {
    const { library } = desktop;
    await desktop.resize(library, 940, 700);
    const files = [info.outputPath("First.xyz"), info.outputPath("Second.abc")];
    for (const file of files) await writeFile(file, "Unsupported extension");
    const notices = library.getByRole("alertdialog");
    const first = notices.filter({ hasText: "[.xyz]" });
    const second = notices.filter({ hasText: "[.abc]" });
    await dropFiles(library, [files[0]]);
    // Focus keeps the toast queue paused while the second notification slides in.
    const message = first.getByRole("button", { name: "Copy notification" });
    const close = first.getByRole("button", { name: "Close notification" });
    await message.focus();
    await dropFiles(library, [files[1]]);
    await expect(message).toBeFocused();
    await expect(async () => {
        const [bottom, top, text, dismiss] = await Promise.all([box(first), box(second), box(message), box(close)]);
        expectPx("Notification left inset", bottom.x, 16);
        expectPx("Notification bottom inset", 700 - bottom.bottom, 48);
        expectPx("Stack left alignment", top.x, bottom.x);
        expectPx("Gap between notifications", bottom.y - top.bottom, 16);
        // Focus adds a 4px border around the 16px padding.
        expectPx("Focused message left inset", text.x - bottom.x, 20);
        expectPx("Focused message top inset", text.y - bottom.y, 20);
        expectBox("Dismiss control", dismiss, { x: bottom.right - 39, y: bottom.y + 4, width: 35, height: 35 });
    }).toPass({ timeout: 10_000 });

    await close.click();
    await expect(first).toHaveCount(0);
    await desktop.resize(library, 760, 640);
    await expect(async () => {
        const remaining = await box(second);
        expectPx("Remaining notification left inset", remaining.x, 16);
        expectPx("Remaining notification bottom inset", 640 - remaining.bottom, 48);
    }).toPass({ timeout: 10_000 });
});

test("bulk import wraps long file names above the confirmation actions", { tag: "@layout" }, async ({ desktop }, info) => {
    const { library } = desktop;
    const files: string[] = [];
    for (let index = 0; index < 6; index++) {
        // Wide glyphs force a wrap without requiring long Windows paths.
        const name = index === 1 ? "WWW ".repeat(15).trimEnd() : "Book";
        const path = info.outputPath(`${name} ${index}.epub`);
        await writeSelectionPublication(path, "columns");
        files.push(path);
    }
    await dropFiles(library, files);
    const dialog = library.getByRole("alertdialog", { name: "Confirm import:" });
    const rows = dialog.getByRole("listitem");
    await expect(rows).toHaveCount(files.length);
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    for (const [width, height] of [[1100, 760], [700, 600]]) {
        await desktop.resize(library, width, height);
        await expect(async () => {
            const [frame, list, abort, accept, ...items] = await Promise.all([
                box(dialog), box(dialog.getByRole("list")), box(cancel), box(dialog.getByRole("button", { name: "Import" })),
                ...files.map((_, i) => box(rows.nth(i))),
            ]);
            expectPx("Confirmation center X", frame.centerX, width / 2);
            expectPx("Confirmation center Y", frame.centerY, height / 2);
            expectPx("Confirmation width", frame.width, 552);
            // The forced vertical scrollbar consumes space only on non-overlay platforms.
            const scrollbar = await dialog.evaluate((el: HTMLElement) => el.offsetWidth - el.clientWidth - 2 * el.clientLeft);
            expectPx("File list inset", list.x - frame.x, 26);
            expectPx("File list width", list.width, 500 - scrollbar);
            expect(items[1].height).toBeGreaterThan(items[0].height);
            items.forEach((row, i) => {
                expectPx("File name left inset", row.x - list.x, 20);
                expectPx("File row " + i, row.y, i ? items[i - 1].bottom : list.y);
            });
            expectPx("File list to actions", accept.y - list.bottom, 20);
            expectPx("Action spacing", accept.x - abort.right, 10);
            expectPx("Import right inset", frame.right - accept.right, 26 + scrollbar);
            expectPx("Import bottom inset", frame.bottom - accept.bottom, 26);
        }).toPass({ timeout: 10_000 });
    }
    await cancel.click();
    await expect(dialog).toBeHidden();
});

test("reject unsupported drops and confirm only supported titles from a mixed batch", async ({ desktop }, info) => {
    const { library } = desktop;
    const unknown = info.outputPath("Invalid.xyz");
    await writeFile(unknown, "Unsupported extension");
    // Keep diagnostic copies inside this test. Simulate a clipboard denial followed by a successful retry.
    const copies = await library.evaluateHandle(() => {
        const messages: string[] = [];
        Object.defineProperty(navigator, "clipboard", { value: {
            writeText: async (message: string) => {
                messages.push(message);
                if (messages.length === 1) throw new DOMException("Denied", "NotAllowedError");
            },
        } });
        return messages;
    });
    await dropFiles(library, [unknown]);
    const notice = library.getByRole("alertdialog").filter({ hasText: /verify the file extension.*\.xyz/ });
    const copy = notice.getByRole("button", { name: "Copy notification" });
    await copy.press("Enter");
    await expect(notice.getByRole("status")).toContainText("Could not copy notification");
    await dropFiles(library, [unknown]);
    await expect(notice).toHaveCount(1);
    await copy.press("Enter");
    await expect(notice.getByRole("status")).toContainText("Copied into the clipboard");
    expect(await copies.jsonValue()).toEqual([expect.stringMatching(/\.xyz/), expect.stringMatching(/\.xyz/)]);
    await copies.dispose();
    await notice.getByRole("button", { name: "Close notification" }).click();
    await expect(notice).toHaveCount(0);

    const books = [resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub"),
        resolve(__dirname, "../customization/profile/thorium_university_press/publications/moby.epub")];
    await dropFiles(library, books);
    const main = library.getByRole("main");
    await expect(main.getByText("Accessible EPUB 3", { exact: true }).first()).toBeVisible();
    await expect(main.getByText("Moby-Dick", { exact: true }).first()).toBeVisible();

    const files = [];
    for (const kind of ["columns", "rtl", "vertical", "spread", "overlay", "pdf"] as const) {
        const file = info.outputPath(kind + (kind === "pdf" ? ".pdf" : ".epub"));
        await writeSelectionPublication(file, kind);
        files.push(file);
    }
    const confirm = library.getByRole("alertdialog", { name: "Confirm import:" });
    await dropFiles(library, [...files, unknown]);
    await expect(confirm.getByRole("listitem")).toHaveCount(files.length);
    await expect(confirm).not.toContainText("Invalid.xyz");
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(confirm).toBeHidden();
    await expect(main.getByText("pdf", { exact: true })).toHaveCount(0);
    await dropFiles(library, files);
    await confirm.getByRole("button", { name: "Import" }).click();
    await desktop.resize(library, 940, 700);
    await expect(main.getByRole("button", { name: /^Menu/ })).toHaveCount(files.length + books.length);
    const previous = main.getByRole("button", { name: "Slide to the left" });
    const next = main.getByRole("button", { name: "Slide to the right" });
    await expect(previous).toBeDisabled();
    await expect(next).toBeEnabled();
    const first = main.getByRole("listitem").first();
    await expect(first).toBeInViewport({ ratio: 0.9 });
    await next.press("Enter");
    await expect(first).not.toBeInViewport();
    await expect(previous).toBeEnabled();
    await previous.click();
    await expect(previous).toBeDisabled();
    await expect(first).toBeInViewport({ ratio: 0.9 });
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    await expect(main.locator("tbody tr")).toHaveCount(files.length + books.length);
});

test("navigate publication pages with keyboard shortcuts, buttons and the page selector", async ({ desktop }, info) => {
    const { library } = desktop;
    const sample = info.outputPath("sample.pdf");
    await writeSelectionPublication(sample, "pdf");
    const pdf = await readFile(sample, "utf8");
    // Unique five-byte page labels keep the PDF stream lengths and cross-reference offsets intact.
    const files = await Promise.all(Array.from({ length: 51 }, async (_, index) => {
        const label = String(index + 1).padStart(5, "0");
        const file = info.outputPath("Document " + label + ".pdf");
        await writeFile(file, pdf.replace("Alpha", label));
        return file;
    }));
    await dropFiles(library, files);
    await library.getByRole("alertdialog").getByRole("button", { name: "Import" }).click();
    await library.getByRole("button", { name: "All publications", exact: true }).click();
    const main = library.getByRole("main");
    await main.getByRole("button", { name: "Table", exact: true }).click();
    const page = main.locator("#pageSelect");
    await expect(page).toHaveAccessibleName("Current page: 1/2", { timeout: 45_000 });
    await expect(main.locator("tbody tr")).toHaveCount(50);
    await main.getByRole("button", { name: /^Title \(/ }).click();
    await main.getByRole("button", { name: "Next", exact: true }).click();
    await expect(main.locator("tbody tr")).toHaveCount(1);
    await expect(main.locator("tbody tr")).toContainText("Document 00051");
    await main.getByRole("button", { name: "Previous", exact: true }).click();
    await expect(page).toHaveValue("0");
    await main.getByRole("button", { name: "Last", exact: true }).click();
    await expect(page).toHaveValue("1");
    await main.getByRole("button", { name: "First", exact: true }).click();
    await expect(page).toHaveValue("0");
    await page.selectOption("1");
    await expect(main.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
    await page.press("Control+t");
    await expect(library.getByRole("heading", { name: "toolbar" })).toBeFocused();
    await library.keyboard.press("Control+F10");
    await expect(main.getByRole("heading", { name: "main content" })).toBeFocused();
    for (const [key, index] of [["ArrowLeft", "0"], ["ArrowRight", "1"], ["Comma", "0"], ["Period", "1"]]) {
        await library.keyboard.press("Control+Shift+" + key);
        await expect(page).toHaveValue(index);
    }
});
