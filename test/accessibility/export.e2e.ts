import { expect } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import { readAnnotationSetFile } from "readium-desktop/main/w3c/annotations/read";
import { enableScreenReader, selectPreface, test } from "./fixtures";

for (const kind of ["Bookmark", "Annotation"] as const) {
    test(`${kind} export returns focus on cancellation, retries a failure and saves both formats`, { tag: "@screen-reader" }, async ({ app, library, reader }, info) => {
        if (process.env.THORIUM_TEST_SCREEN_READER === "1") {
            await enableScreenReader(app, library, reader);
        }
        const { expectSavedNote } = await selectPreface(reader, app);
        const bookmark = kind === "Bookmark";
        const note = `Preface ${kind} text`;
        await reader.keyboard.press(bookmark ? "Alt+Shift+b" : "Alt+Shift+a");
        const editor = reader.getByRole("dialog", { name: kind, exact: true });
        await editor.getByRole("textbox", { name: `${kind} note` }).fill(note);
        await editor.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await expect(editor).toBeHidden();
        await expectSavedNote(kind);

        const output = {
            html: info.outputPath("export.html"),
            json: info.outputPath("export.annotation"),
            archive: info.outputPath("export.annotations"),
            blocked: info.outputPath("not-a-directory", "export.html"),
            cancelled: info.outputPath("cancelled.annotation"),
        };
        await writeFile(info.outputPath("not-a-directory"), "block file creation");
        await writeFile(output.html, "previous export");
        const win = await app.browserWindow(reader);
        const downloads = await win.evaluateHandle((window, output) => {
            const results: Array<{ name: string, file: string, state: string, title?: string }> = [];
            window.webContents.session.on("will-download", (event: Electron.Event, item: Electron.DownloadItem, source: Electron.WebContents) => {
                if (source !== window.webContents) {
                    event.preventDefault();
                    return;
                }
                const name = item.getFilename();
                const file = results.length === 0 ? output.cancelled :
                    results.length === 2 ? output.blocked :
                        name.endsWith(".html") ? output.html : name.endsWith(".annotations") ? output.archive : output.json;
                const record = { name, file, state: "started", title: item.getSaveDialogOptions().title };
                item.setSavePath(file);
                results.push(record);
                item.once("done", (_event, state) => { record.state = state; });
                if (file === output.cancelled) item.cancel();
            });
            return results;
        }, output);

        await reader.keyboard.press(bookmark ? "Control+Shift+b" : "Control+Shift+a");
        const section = `${kind}s`;
        const panel = reader.getByRole("tabpanel", { name: section });
        await expect(panel).toBeFocused();
        await expect(panel).toContainText(note);
        const name = `Export notes (${section})`;
        const trigger = panel.getByRole("button", { name, exact: true });
        await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
        for (const command of ["Sorting Options", "Filter Options (0)", "Import notes", name]) {
            await reader.keyboard.press("Tab");
            await expect(panel.getByRole("button", { name: command, exact: true })).toBeFocused();
        }
        await reader.keyboard.press("Enter");
        const dialog = reader.getByRole("dialog", { name, exact: true });
        await expect(dialog).toHaveAccessibleDescription("Name the exported notes:");
        const title = dialog.getByRole("textbox", { name: "Title", exact: true });
        const format = dialog.getByRole("combobox", { name: "Format", exact: true });
        const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
        const save = dialog.getByRole("button", { name: "Save notes as...", exact: true });
        await expect(title).toBeFocused();
        await title.fill("Discarded");
        await reader.keyboard.press("Tab");
        await expect(format).toBeFocused();
        await reader.keyboard.press("ArrowDown");
        await expect(format).toHaveValue("html");
        await reader.keyboard.press("Tab");
        await expect(cancel).toBeFocused();
        await reader.keyboard.press("Space");
        await expect(dialog).toBeHidden();
        await expect(trigger).toBeFocused();

        for (const key of ["Space", "Enter", "Space"]) {
            await reader.keyboard.press(key);
            await expect(title).toBeFocused();
            await expect(title).toHaveValue("Accessible EPUB 3");
            await expect(format).toHaveValue("annotation");
            await reader.keyboard.press("Escape");
            await expect(trigger).toBeFocused();
        }
        expect(await downloads.jsonValue()).toEqual([]);

        await reader.keyboard.press("Enter");
        await expect(title).toBeFocused();
        for (const field of [format, cancel, save]) {
            await reader.keyboard.press("Tab");
            await expect(field).toBeFocused();
        }
        await reader.keyboard.press("Enter");
        await expect.poll(async () => (await downloads.jsonValue())[0]?.state).toBe("cancelled");
        await expect(dialog).toBeHidden();
        await expect(trigger).toBeFocused();
        await expect(readFile(output.cancelled)).rejects.toMatchObject({ code: "ENOENT" });

        const exportTitle = `Preface ${section}`;
        const motivation = bookmark ? "bookmarking" : "highlighting";
        for (const type of ["annotation", "html"]) {
            await reader.keyboard.press("Enter");
            await expect(title).toBeFocused();
            await title.fill(exportTitle);
            await reader.keyboard.press("Tab");
            if (type === "html") {
                await reader.keyboard.press("ArrowDown");
            }
            await expect(format).toHaveValue(type);
            await reader.keyboard.press("Tab");
            await reader.keyboard.press("Tab");
            await expect(save).toBeFocused();
            if (type === "html") {
                // Simulate one failure while preparing the download, before Electron receives a file.
                await reader.evaluate(() => {
                    const create = URL.createObjectURL;
                    URL.createObjectURL = blob => {
                        if (blob instanceof Blob && blob.type === "text/html") {
                            URL.createObjectURL = create;
                            throw new Error("Cannot prepare the HTML export");
                        }
                        return create.call(URL, blob);
                    };
                });
                await reader.keyboard.press("Enter");
                await expect(dialog.getByRole("alert")).toHaveText("Download failed.");
                await expect(save).toBeFocused();
                await expect(save).toBeEnabled();
                await expect(title).toHaveValue(exportTitle);
                await expect(format).toHaveValue(type);
                expect(await downloads.jsonValue()).toHaveLength(2);

                // Hold only this detached download until the pending form has been checked.
                const transfer = await reader.evaluateHandle(() => {
                    const click = HTMLAnchorElement.prototype.click;
                    const pending: { link?: HTMLAnchorElement } = {};
                    HTMLAnchorElement.prototype.click = function() {
                        if (this.download && this.protocol === "blob:") {
                            HTMLAnchorElement.prototype.click = click;
                            pending.link = this;
                        } else {
                            click.call(this);
                        }
                    };
                    return pending;
                });
                await reader.keyboard.press("Enter");
                await expect.poll(() => transfer.evaluate(pending => !!pending.link)).toBe(true);
                await expect(dialog.getByRole("status")).toHaveText(`Downloading ${exportTitle}.`);
                await expect(title).not.toBeEditable();
                await expect(format).toBeDisabled();
                await expect(save).toBeFocused();
                await expect(save).toHaveAttribute("aria-busy", "true");
                await expect(cancel).toBeEnabled();
                await reader.keyboard.press("Enter");
                expect(await downloads.jsonValue()).toHaveLength(2);
                // Electron cannot create a child of a regular file. The retry replaces only the chosen output.
                await transfer.evaluate(pending => pending.link.click());
                await transfer.dispose();
                await expect.poll(async () => (await downloads.jsonValue())[2]?.state).toBe("interrupted");
                await expect(dialog.getByRole("alert")).toHaveText("Download failed.");
                await expect(dialog.getByRole("status")).toBeEmpty();
                await expect(title).toBeEditable();
                await expect(format).toBeEnabled();
                await expect(save).toBeFocused();
                await expect(save).toBeEnabled();
                await expect(title).toHaveValue(exportTitle);
                await expect(format).toHaveValue(type);
                expect(await readFile(output.html, "utf8")).toBe("previous export");
            }
            await reader.keyboard.press("Enter");
            await expect(dialog).toBeHidden();
            await expect(trigger).toBeFocused();
            const results = await downloads.jsonValue();
            expect(results.map(item => item.state)).toEqual(type === "html" ?
                ["cancelled", "completed", "interrupted", "completed"] : ["cancelled", "completed"]);
            const saved = results[results.length - 1];
            expect(saved.title).toBe("Save as — " + saved.name);
            if (type === "html") {
                expect(saved.name).toBe(exportTitle + ".html");
                const html = await readFile(saved.file, "utf8");
                expect(html).toContain(`<h2>${motivation}</h2>`);
                expect(html).toContain(note);
            } else {
                expect([exportTitle + ".annotation", exportTitle + ".annotations"]).toContain(saved.name);
                expect(JSON.parse(await readAnnotationSetFile(saved.file))).toMatchObject({
                    title: exportTitle,
                    items: [{ motivation, body: { value: note } }],
                });
            }
            await expect(trigger).toBeFocused();
        }
    });
}
