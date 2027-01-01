import { expect } from "@playwright/test";
import * as path from "node:path";
import { selectPreface } from "../accessibility/fixtures";
import { test } from "./fixtures";

test("import an EPUB, annotate the Preface and resume there after restarting", { tag: "@smoke" }, async ({ desktop }) => {
    const title = "Accessible EPUB 3";
    const note = "Review this quotation after resizing";
    await desktop.importBook(path.resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub"));
    const reader = await desktop.openBook(title);
    await desktop.resize(reader, 1100, 700);
    await selectPreface(reader, desktop.app);
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await expect(editor.locator("form p").first()).toHaveText("Preface");
    await editor.getByRole("textbox", { name: "Annotation note" }).fill(note);
    await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(editor).toBeHidden();

    await desktop.resize(reader, 800, 640);
    const navigation = reader.getByRole("button", { name: "Navigation", exact: true });
    await expect(navigation).toBeInViewport({ ratio: 1 });
    await expect.poll(() => reader.locator("webview[src*='/pr01.xhtml']").evaluate(el =>
        (el as Electron.WebviewTag).executeJavaScript(`(() => {
            const rect = document.getElementById("preface_h")?.getBoundingClientRect();
            return rect && rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.left < innerWidth;
        })()`))).toBe(true);
    await desktop.closeReader(reader);
    await desktop.restart();

    const reopened = await desktop.openBook(title);
    await expect(reopened.locator("webview[src*='/pr01.xhtml']")).toBeVisible();
    await reopened.getByRole("button", { name: "Navigation", exact: true }).click();
    await reopened.getByRole("tab", { name: "Annotations", exact: true }).click();
    const annotation = reopened.getByRole("tabpanel", { name: "Annotations" }).locator("ol > li");
    await expect(annotation).toHaveCount(1);
    await expect(annotation).toContainText(note);
    await expect(annotation).toContainText("Preface");
});
