import { expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { noteStore, openPreface, selectPreface } from "../accessibility/fixtures";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { saveDownload, test } from "./fixtures";

const epub = resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub");

async function openNotes(reader: Page, name: "Bookmarks" | "Annotations") {
    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    await reader.getByRole("tab", { name, exact: true }).click();
    return reader.getByRole("tabpanel", { name });
}

async function sortNotes(reader: Page, order: "progression" | "lastCreated" | "lastModified") {
    await reader.getByRole("button", { name: "Sorting Options" }).click();
    const option = reader.getByRole("option", { name: order, exact: true });
    await option.click();
    await expect(option).toHaveAttribute("aria-selected", "true");
    await reader.keyboard.press("Escape");
}

async function exportNotes(app: ElectronApplication, page: Page, title: string, format: "annotation" | "html", fromLibrary = false) {
    const file = test.info().outputPath(title + "." + format);
    await saveDownload(app, page, file, async () => {
        await page.getByRole("button", { name: "Export notes" }).click();
        if (!fromLibrary) {
            await page.getByRole("textbox", { name: "Title" }).fill(title);
            await page.locator("select[name=file_type]").selectOption(format);
            await page.getByRole("button", { name: "Save notes as..." }).click();
        }
    });
    return file;
}

async function importNotes(app: ElectronApplication, page: Page, file: string) {
    await app.evaluate(({ dialog }, selected) => {
        const open = dialog.showOpenDialog;
        dialog.showOpenDialog = async () => {
            dialog.showOpenDialog = open;
            return { canceled: false, filePaths: [selected] };
        };
    }, file);
    await page.getByRole("button", { name: "Import notes" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Import notes?" });
    await expect(confirm).toContainText("Accessible EPUB 3");
    return confirm;
}

async function deleteNotes(reader: Page, panel: Locator, name: "bookmarks" | "annotations") {
    const prompt = "Delete " + name + "?";
    await panel.getByRole("button", { name: prompt }).click();
    const confirm = reader.getByRole("alertdialog", { name: prompt });
    await confirm.getByRole("button", { name: "Yes" }).click();
    await expect(confirm).toBeHidden();
}

test("bookmarks follow their chapters and support editing, filtering and selective export", async ({ desktop }) => {
    await desktop.importBook(epub);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    const toggle = reader.getByRole("checkbox", { name: /^Bookmark \(/ });
    await reader.keyboard.press("Control+b");
    await expect(toggle).toBeChecked();
    await toggle.press("Enter");
    await expect(toggle).not.toBeChecked();

    await reader.keyboard.press("Alt+Shift+b");
    const editor = reader.getByRole("dialog", { name: "Bookmark", exact: true });
    await editor.getByRole("textbox", { name: "Bookmark note" }).fill("Discarded");
    await reader.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    await expect(toggle).not.toBeChecked();
    await reader.keyboard.press("Alt+Shift+b");
    await expect(editor.getByRole("textbox", { name: "Bookmark note" })).toHaveValue("");
    await editor.getByRole("textbox", { name: "Bookmark note" }).fill("First chapter");
    await editor.getByTitle("Green", { exact: true }).click();
    await editor.getByRole("combobox", { name: "Tag" }).fill("Review");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editor).toBeHidden();
    await expect(toggle).toBeChecked();

    await reader.getByRole("button", { name: "Navigation", exact: true }).click();
    await reader.getByText("1. Introduction", { exact: true }).first().click();
    await expect(reader.locator("webview[src*='/ch01.xhtml']")).toBeVisible();
    await expect(toggle).toHaveAccessibleName("Bookmark (Add)");
    await expect(toggle).not.toBeChecked();
    await toggle.press("Enter");
    await expect(toggle).toBeChecked();

    const panel = await openNotes(reader, "Bookmarks");
    const cards = panel.locator("ol > li");
    await expect(cards).toHaveCount(2);
    await expect(cards.last()).toContainText("First chapter");
    await sortNotes(reader, "progression");
    await expect(cards.first()).toContainText("First chapter");
    const edit = cards.first().getByRole("button", { name: "Edit" });
    await edit.click();
    const text = panel.getByRole("textbox", { name: "Bookmark note" });
    await text.fill("Discard this change");
    await text.press("Escape");
    await expect(cards.first()).toContainText("First chapter");
    await edit.click();
    await expect(text).toHaveValue("First chapter");
    await text.fill("Opening **remarks**");
    await panel.getByRole("button", { name: "Save", exact: true }).click();
    await expect(cards.first().locator("strong")).toHaveText("remarks");
    await sortNotes(reader, "lastModified");
    await cards.first().getByText("Review", { exact: true }).press("Enter");
    await expect(cards).toHaveCount(1);
    const html = await exportNotes(desktop.app, reader, "Reading list", "html");
    expect(await readFile(html, "utf8")).toContain("<strong>remarks</strong>");
    const file = await exportNotes(desktop.app, reader, "Review", "annotation");
    expect(JSON.parse(await readFile(file, "utf8")).items).toMatchObject([{
        motivation: "bookmarking", body: { value: "Opening **remarks**", color: "green", tags: ["Review"] },
        target: { source: expect.stringMatching(/pr01\.xhtml$/) },
    }]);

    await panel.getByRole("button", { name: "Filter Options" }).click();
    await reader.getByRole("button", { name: "None: Filter by Tag" }).click();
    await reader.keyboard.press("Escape");
    await expect(cards).toHaveCount(2);
    await cards.first().getByRole("button", { name: /Go to the content/ }).click();
    await expect(reader.locator("webview[src*='/pr01.xhtml']")).toBeVisible();
    await expect(toggle).toBeChecked();
    await openNotes(reader, "Bookmarks");
    await cards.filter({ hasText: "remarks" }).getByRole("button", { name: "Delete" }).click();
    await reader.getByText("Delete", { exact: true }).click();
    await expect(cards).toHaveCount(1);
    await expect(cards).not.toContainText("remarks");
    await deleteNotes(reader, panel, "bookmarks");
    await expect(cards).toHaveCount(0);
    const confirm = await importNotes(desktop.app, reader, file);
    await confirm.getByRole("button", { name: "Import all notes" }).click();
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Opening remarks");
});

test("annotations retain quote, style and tags through export, import and conflict resolution", async ({ desktop }) => {
    await desktop.importBook(epub);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await selectPreface(reader, desktop.app);
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await editor.getByRole("textbox", { name: "Annotation note" }).fill("Initial review");
    await editor.getByTitle("Purple", { exact: true }).click();
    await editor.getByTitle("Underline", { exact: true }).click();
    await editor.getByRole("combobox", { name: "Tag" }).fill("Important");
    await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(editor).toBeHidden();
    const panel = await openNotes(reader, "Annotations");
    const cards = panel.locator("ol > li");
    await expect(cards).toContainText("Initial review");
    await cards.getByRole("button", { name: "Edit" }).click();
    const text = panel.getByRole("textbox", { name: "Annotation note" });
    await text.fill("Ignore this draft");
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(cards).toContainText("Initial review");
    await cards.getByRole("button", { name: "Edit" }).click();
    await text.fill("Final review");
    await panel.getByRole("button", { name: "Save", exact: true }).press("Enter");
    await expect(cards).toContainText("Final review");
    const file = await exportNotes(desktop.app, reader, "Review", "annotation");
    const exported = JSON.parse(await readFile(file, "utf8"));
    expect(exported).toMatchObject({
        title: "Review", items: [{
            motivation: "highlighting", body: { value: "Final review", color: "purple", highlight: "underline", tags: ["Important"] },
            target: { source: expect.stringMatching(/pr01\.xhtml$/), selector: expect.arrayContaining([expect.objectContaining({ exact: "Preface" })]) },
        }],
    });
    await deleteNotes(reader, panel, "annotations");
    await expect(cards).toHaveCount(0);
    const confirm = await importNotes(desktop.app, reader, file);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(cards).toHaveCount(0);
    await importNotes(desktop.app, reader, file);
    await confirm.getByRole("button", { name: "Import all notes" }).click();
    await expect(cards).toContainText("Final review");
    await expect(cards).toContainText("Preface");
    await expect(cards).toContainText("Important");

    const existing = exported.items[0];
    exported.items.push({
        ...existing, id: "urn:uuid:" + randomUUID(),
        body: { ...existing.body, value: "A second observation" },
    });
    existing.created = "2020-01-01T00:00:00Z";
    existing.modified = "2021-01-01T00:00:00Z";
    existing.body.value = "Older revision";
    await writeFile(file, JSON.stringify(exported));
    await importNotes(desktop.app, reader, file);
    await expect(confirm).toContainText("1 older note");
    await confirm.getByRole("button", { name: "Import only conflict-free notes" }).press("Enter");
    await expect(confirm).toBeHidden();
    await expect(cards).toHaveCount(2);
    await expect(panel).toContainText("A second observation");
    await expect(panel).not.toContainText("Older revision");
    await cards.filter({ hasText: "Final review" }).getByRole("button", { name: /Preface/ }).click();
    await expect(panel).toBeHidden();
});

async function readingGroup() {
    const file = test.info().outputPath("reading-group.annotation");
    const chapters = [
        ["pr01", "Preface"], ["pr01s02", "Using Code Examples"], ["pr01s03", "Safari® Books Online"],
        ["pr01s04", "How to Contact Us"], ["pr01s05", "Acknowledgments"], ["ch01", "Introduction"],
        ["ch01s02", "Accessibility and Usability"],
    ];
    const items = chapters.flatMap(([chapter, heading], index) => ["bookmarking", "highlighting"].map(motivation => ({
        id: "urn:uuid:" + randomUUID(),
        type: "Annotation",
        motivation,
        created: new Date(Date.UTC(2025, 0, index + 1)).toISOString(),
        modified: new Date(Date.UTC(2025, 1, 7 - index)).toISOString(),
        creator: { type: "Person", id: "urn:uuid:" + randomUUID(), name: index % 2 ? "Riley" : "Morgan" },
        body: {
            type: "TextualBody", value: "Reading stop " + (index + 1),
            tags: [index % 2 ? "Pending" : "Resolved"], color: index % 2 ? "green" : "purple",
            highlight: motivation === "bookmarking" ? "bookmark" : index % 2 ? "underline" : "outline",
        },
        target: {
            source: "EPUB/" + chapter + ".xhtml",
            selector: motivation === "bookmarking" ? [] : [{ type: "TextQuoteSelector", exact: heading }],
        },
    })));
    await writeFile(file, JSON.stringify({
        "@context": "http://www.w3.org/ns/anno.jsonld", type: "AnnotationSet", id: "urn:uuid:" + randomUUID(),
        about: { "dc:title": "Accessible EPUB 3" }, items,
    }));
    return file;
}

test("imported annotations and bookmarks paginate separately and bulk deletion respects the active tag", async ({ desktop }) => {
    const file = await readingGroup();
    await desktop.importBook(epub);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    await openNotes(reader, "Annotations");
    const confirm = await importNotes(desktop.app, reader, file);
    await expect(confirm).toContainText("14 notes");
    await confirm.getByRole("button", { name: "Import all notes" }).click();
    await expect(confirm).toBeHidden();
    for (const name of ["Annotations", "Bookmarks"] as const) {
        await reader.getByRole("tab", { name, exact: true }).click();
        const panel = reader.getByRole("tabpanel", { name });
        const cards = panel.locator("ol > li");
        const pages = panel.getByRole("combobox", { name: "Page" });
        await expect(cards).toHaveCount(5);
        await expect(cards.first()).toContainText("Reading stop 7");
        await panel.getByTitle("Next", { exact: true }).click();
        await expect(cards).toHaveCount(2);
        await expect(cards.last()).toContainText("Reading stop 1");
        await panel.getByTitle("First", { exact: true }).click();
        await expect(pages).toHaveValue("1");
        await panel.getByTitle("Last", { exact: true }).click();
        await expect(pages).toHaveValue("2");
        await panel.getByTitle("Previous", { exact: true }).click();
        await expect(pages).toHaveValue("1");
        await pages.selectOption("2");
        await expect(cards).toHaveCount(2);
        await pages.selectOption("1");
        await sortNotes(reader, "lastModified");
        await expect(cards.first()).toContainText("Reading stop 1");
        await sortNotes(reader, "progression");
        await sortNotes(reader, "lastCreated");
        await expect(cards.first()).toContainText("Reading stop 7");
        await cards.first().locator("a").filter({ hasText: "Morgan" }).press("Enter");
        await expect(cards).toHaveCount(4);
        await panel.getByRole("button", { name: "Filter Options" }).click();
        for (const filter of name === "Bookmarks" ? ["Color"] : ["Tag", "Type", "Creator"]) {
            await reader.getByRole("button", { name: "All: Filter by " + filter }).click();
            await reader.keyboard.press("Escape");
            await expect(cards).toHaveCount(5);
            await panel.getByRole("button", { name: "Filter Options" }).click();
            await reader.getByRole("button", { name: "None: Filter by " + filter }).click();
        }
        if (name === "Bookmarks") await reader.getByRole("button", { name: "None: Filter by Creator" }).click();
        await reader.keyboard.press("Escape");
        await cards.locator("a").filter({ hasText: "Pending" }).first().press("Space");
        await expect(cards).toHaveCount(3);
        await expect(pages).toBeHidden();
        await deleteNotes(reader, panel, name === "Bookmarks" ? "bookmarks" : "annotations");
        await expect(cards).toHaveCount(4);
        await expect(panel).not.toContainText("Pending");
        await expect(panel).toContainText("Resolved");
    }
});

test("a library import can be exported before opening the book and read from both navigation tabs", async ({ desktop }) => {
    const { library, app } = desktop;
    await desktop.importBook(epub);
    const menu = library.getByRole("main").getByRole("button", { name: /Menu.*Accessible EPUB 3/ }).first();
    await menu.click();
    const confirm = await importNotes(app, library, await readingGroup());
    await expect(confirm).toContainText("14 notes");
    await confirm.getByRole("button", { name: "Import all notes" }).press("Enter");
    await expect(library.getByRole("alert").filter({ hasText: "Import completed successfully." })).toBeVisible();
    const file = await exportNotes(app, library, "Book notes", "annotation", true);
    const { items, title } = JSON.parse(await readFile(file, "utf8"));
    expect(title).toBe("Accessible EPUB 3");
    expect(items).toHaveLength(14);
    expect(items).toEqual(expect.arrayContaining([
        expect.objectContaining({ motivation: "bookmarking" }), expect.objectContaining({ motivation: "highlighting" }),
    ]));
    await library.keyboard.press("Escape");
    const reader = await desktop.openBook("Accessible EPUB 3");
    await expect(reader.locator("webview").first()).toBeVisible();
    await reader.keyboard.press("Control+Shift+b");
    await expect(reader.getByRole("tabpanel", { name: "Bookmarks" })).toContainText("Reading stop 7");
    await reader.getByRole("tab", { name: "Annotations", exact: true }).click();
    await expect(reader.getByRole("tabpanel", { name: "Annotations" })).toContainText("Reading stop 7");
});

test("quick annotations recover from a failed save and share visibility settings with bookmarks", async ({ desktop }) => {
    await desktop.importBook(epub);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await expect(reader.locator("webview").first()).toBeVisible();
    const panel = await openNotes(reader, "Annotations");
    await panel.getByRole("button", { name: "Annotation Options" }).click();
    const instant = reader.getByRole("checkbox", { name: /Instant mode/ });
    const quick = reader.getByRole("checkbox", { name: /Quick create/ });
    const margin = reader.getByRole("checkbox", { name: "Display in margins" });
    const hide = reader.getByRole("checkbox", { name: "Do not display" });
    await instant.press("Space");
    await expect(instant).toBeChecked();
    await instant.press("Space");
    await expect(instant).not.toBeChecked();
    await quick.press("Space");
    await expect(quick).toBeChecked();
    await margin.press("Space");
    await expect(margin).toBeChecked();
    await hide.press("Space");
    await expect(hide).toBeChecked();
    await expect(margin).not.toBeChecked();
    await reader.keyboard.press("Escape");
    await reader.getByRole("tab", { name: "Bookmarks" }).click();
    await reader.getByRole("button", { name: "Annotation Options" }).click();
    await expect(hide).toBeChecked();
    await hide.press("Space");
    await expect(hide).not.toBeChecked();
    await hide.press("Space");
    await expect(hide).toBeChecked();
    await reader.keyboard.press("Escape");
    await reader.getByRole("tab", { name: "Table of Contents" }).click();
    await reader.keyboard.press("Escape");
    await selectPreface(reader, desktop.app);

    const store = noteStore(desktop.app);
    await store.blockInserts();
    await reader.keyboard.press("Alt+Shift+a");
    const recovery = reader.getByRole("alert").filter({ hasText: "The annotation could not be saved." });
    await expect(recovery).toContainText("Preface");
    await expect(reader.getByRole("textbox", { name: "Annotation note" })).toBeHidden();
    await store.allowInserts();
    await recovery.getByRole("button", { name: "Retry" }).press("Enter");
    await expect(recovery).toBeHidden();
    await openNotes(reader, "Annotations");
    // Creating a new note switches hidden highlights back on.
    await panel.getByRole("button", { name: "Annotation Options" }).click();
    await expect(hide).not.toBeChecked();
    await reader.keyboard.press("Escape");
    const card = panel.locator("ol > li");
    await expect(card).toHaveCount(1);
    await expect(card).toContainText("Preface");
    await card.getByRole("button", { name: "Delete" }).click();
    await reader.getByText("Delete", { exact: true }).click();
    await expect(card).toHaveCount(0);
});

test("PDF bookmarks follow page turns and remove only the bookmark on the active page", async ({ desktop }, info) => {
    const file = info.outputPath("Page markers.pdf");
    await writeSelectionPublication(file, "pdf");
    await desktop.importBook(file);
    const reader = await desktop.openBook("Page markers");
    // The PDF guest renders before its locator reaches Thorium's bookmark controls.
    const expectPage = async (page: number) => {
        await reader.getByRole("button", { name: "Navigation", exact: true }).click();
        const tab = reader.getByRole("tab", { name: "Go to page" });
        await tab.click();
        await expect(reader.getByText(`Current page: ${page}/3`, { exact: true })).toBeVisible();
        await reader.keyboard.press("Escape");
        await expect(tab).toBeHidden();
    };
    await expect(reader.locator("webview[src*='/web/viewer.html']")).toBeVisible();
    await expectPage(1);
    const toggle = reader.getByRole("checkbox", { name: /^Bookmark \(/ });
    await reader.locator("label[for=bookmarkButton]").click();
    await expect(toggle).toBeChecked();
    await reader.keyboard.press("Control+Period");
    await expectPage(2);
    await expect(toggle).not.toBeChecked();
    await reader.keyboard.press("Alt+Shift+b");
    const editor = reader.getByRole("dialog", { name: "Bookmark", exact: true });
    await editor.getByRole("textbox", { name: "Bookmark note" }).fill("Important diagram");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(toggle).toBeChecked();
    const panel = await openNotes(reader, "Bookmarks");
    const cards = panel.locator("ol > li");
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText("Important diagram");
    await cards.last().getByRole("button", { name: /Go to the content/ }).click();
    await expect(panel).toBeHidden();
    await expectPage(1);
    await expect(toggle).toBeChecked();
    await reader.locator("label[for=bookmarkButton]").click();
    await expect(toggle).not.toBeChecked();
    await openNotes(reader, "Bookmarks");
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Important diagram");
    await cards.getByRole("button", { name: "Edit" }).click();
    await cards.getByRole("button", { name: "Delete" }).click();
    await expect(cards).toHaveCount(0);
});

async function clickHeading(view: Locator, shift = false) {
    // Click the actual word, independent of how the navigator paints its highlight.
    const [x, y] = await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const range = document.createRange();
        range.selectNodeContents(document.getElementById("preface_h"));
        const rect = range.getBoundingClientRect();
        return [(rect.x + rect.width / 2) / innerWidth, (rect.y + rect.height / 2) / innerHeight];
    })()`));
    const box = await view.boundingBox();
    const reader = view.page();
    if (shift) await reader.keyboard.down("Shift");
    await reader.mouse.click(box.x + x * box.width, box.y + y * box.height);
    if (shift) await reader.keyboard.up("Shift");
}

test("Shift-clicking highlighted EPUB text opens the matching note for editing and deletion", async ({ desktop }) => {
    await desktop.importBook(epub);
    const reader = await desktop.openBook("Accessible EPUB 3");
    const { selection } = await selectPreface(reader, desktop.app);
    await reader.keyboard.press("Alt+Shift+a");
    const editor = reader.getByRole("dialog", { name: "Annotation", exact: true });
    await editor.getByRole("textbox", { name: "Annotation note" }).fill("Check this heading");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editor).toBeHidden();
    await expect.poll(selection).toMatchObject({ text: "" });

    const view = reader.locator("webview[src*='/pr01.xhtml']");
    const highlights = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(
        "document.querySelectorAll('.R2_CLASS_HIGHLIGHT_CONTAINER[data-group=annotation]').length"));
    await expect.poll(highlights).toBe(1);
    await reader.keyboard.press("Control+Alt+Shift+z");
    const options = reader.getByRole("button", { name: "Annotation Options" });
    const margin = reader.getByRole("checkbox", { name: "Display in margins" });
    await openNotes(reader, "Annotations");
    await options.click();
    await expect(margin).toBeChecked();
    await reader.keyboard.press("Escape");
    await reader.keyboard.press("Escape");
    await reader.keyboard.press("Control+Alt+Shift+z");
    await openNotes(reader, "Annotations");
    await options.click();
    await expect(margin).not.toBeChecked();
    await reader.keyboard.press("Escape");
    await reader.keyboard.press("Escape");
    await expect.poll(highlights).toBe(1);
    await clickHeading(view, true);
    const panel = reader.getByRole("tabpanel", { name: "Annotations" });
    const text = panel.getByRole("textbox", { name: "Annotation note" });
    await expect(text).toHaveValue("Check this heading");
    await text.fill("Discard this change");
    await text.press("Escape");
    const card = panel.locator("ol > li");
    await expect(card).toContainText("Check this heading");
    await card.getByRole("button", { name: "Edit" }).click();
    await card.getByRole("button", { name: "Delete" }).click();
    await expect(panel.locator("ol > li")).toHaveCount(0);
    await reader.keyboard.press("Escape");
    await expect.poll(highlights).toBe(0);
});

test("clicking a search highlight changes its color without opening the notes panel", async ({ desktop }) => {
    await desktop.importBook(epub);
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    const view = reader.locator("webview[src*='/pr01.xhtml']");
    const search = reader.getByRole("button", { name: "Search publication" });
    await search.click();
    const input = reader.getByRole("searchbox");
    await input.fill("Preface");
    await input.press("Enter");
    const headingColor = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const heading = document.getElementById("preface_h");
        for (const [name, highlights] of CSS.highlights) {
            if ([...highlights].some(range => heading.contains(range.startContainer))) {
                return getComputedStyle(heading, "::highlight(" + name + ")").backgroundColor;
            }
        }
    })()`));
    await expect.poll(headingColor).toBeTruthy();
    const initial = await headingColor();
    await clickHeading(view);
    await expect.poll(async () => (await headingColor()) || initial).not.toBe(initial);
    await expect(reader.getByRole("tabpanel", { name: "Annotations" })).toBeHidden();
    await input.press("Escape");
    await expect(input).toBeHidden();
    await expect.poll(headingColor).toBeUndefined();
});
