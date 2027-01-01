import { expect, type Page } from "@playwright/test";
import { expectPositionAnnouncement, test as base } from "./fixtures";
import { writeSelectionPublication } from "../accessibility/selectionPublications";

const test = base.extend<{ publication: (kind: "overlay" | "audiobook" | "divina" | "spread") => Promise<Page> }>({
    publication: async ({ desktop }, use, info) => {
        await use(async kind => {
            const extension = kind === "spread" || kind === "overlay" ? "epub" : kind;
            const path = info.outputPath(kind + "." + extension);
            await writeSelectionPublication(path, kind);
            await desktop.importBook(path);
            const reader = await desktop.openBook(kind);
            await expect(reader.getByRole("button", { name: "Reader settings" })).toBeVisible();
            return reader;
        });
    },
});

async function checkPosition(reader: Page, expected: RegExp) {
    await expectPositionAnnouncement(reader, expected);
    await reader.keyboard.press("Control+Shift+i");
    const dialog = reader.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Progression" })).toBeFocused();
    await expect(dialog).toContainText(expected);
    await reader.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
}

test("media overlays support playback, rate changes and custom highlighting", async ({ publication }) => {
    const reader = await publication("overlay");
    const button = (name: string) => reader.getByRole("button", { name, exact: true });
    await expect(reader.locator("webview[src*='/page0.xhtml']")).toBeVisible();
    await button("Activate Readaloud").click();
    await button("Pause Readaloud").click();
    await expect(button("Play Readaloud")).toBeVisible();
    await button("Play Readaloud").click();
    await expect(button("Pause Readaloud")).toBeVisible();
    await button("Pause Readaloud").click();
    await reader.keyboard.press("Control+6");
    await button("TTS options").click();
    const rate = reader.getByRole("combobox", { name: /Readaloud playback rate/ });
    await expect(rate).toHaveValue("1.1x");
    for (const name of ["Captions / clean view", "Disable continuous play", "Custom highlighting"]) {
        const option = reader.getByRole("checkbox", { name, exact: true });
        await option.press("Space");
        await expect(option).toBeChecked();
    }
    const skip = reader.getByRole("checkbox", { name: "Skippability" });
    await skip.press("Space");
    await expect(skip).not.toBeChecked();
    await reader.keyboard.press("Escape");
    await reader.keyboard.press("Control+5");
    await reader.keyboard.press("Control+7");
    await button("Stop Readaloud").click();
    await expect(button("Activate Readaloud")).toBeVisible();
    await reader.keyboard.press("Control+2");
    await expect(button("Pause Readaloud")).toBeVisible();
    await reader.keyboard.press("Control+2");
    await expect(button("Play Readaloud")).toBeVisible();
    await reader.keyboard.press("Control+2");
    await expect(button("Pause Readaloud")).toBeVisible();
    await reader.keyboard.press("Control+4");
    await expect(button("Activate Readaloud")).toBeVisible();
    await button("TTS options").click();
    await expect(rate).toHaveValue("1x");
    const tts = reader.getByRole("checkbox", { name: "Ignore pre-recorded audio, use TTS" });
    await tts.press("Space");
    await expect(tts).toBeChecked();
});

test("audiobook controls pause, seek and adjust playback speed in the publication", async ({ publication }) => {
    const reader = await publication("audiobook");
    const view = reader.locator("webview");
    await expect(view).toBeVisible();
    await expect(reader.getByRole("button", { name: "Search publication" })).toBeDisabled();
    const state = () => view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const audio = document.querySelector("audio");
        return audio && { paused: audio.paused, time: audio.currentTime, rate: audio.playbackRate };
    })()`));
    // The host can show the webview before Electron accepts guest script calls.
    await expect(async () => {
        expect(await state()).toMatchObject({ paused: false, rate: 1 });
    }).toPass({ timeout: 12_000 });
    await reader.keyboard.press("Control+2");
    await expect.poll(state).toMatchObject({ paused: true });
    await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
        const slider = document.getElementById("r2-audio-slider");
        slider.value = 50;
        slider.dispatchEvent(new Event("input"));
        const speed = document.getElementById("r2-audio-rate");
        speed.value = "1.5";
        speed.dispatchEvent(new Event("change"));
    })()`));
    await expect.poll(state).toMatchObject({ paused: true, time: 4, rate: 1.5 });
    await checkPosition(reader, /50% \[.*04 \/ .*08\]/);
    const bookmark = reader.getByRole("checkbox", { name: /^Bookmark \(/ });
    await reader.keyboard.press("Control+b");
    await expect(bookmark).toBeChecked();
    await reader.keyboard.press("Control+Shift+b");
    const bookmarks = reader.getByRole("tabpanel", { name: "Bookmarks" });
    await expect(bookmarks.locator("ol > li")).toContainText(/04.*50%/);
    await reader.keyboard.press("Escape");
    await expect(bookmarks).toBeHidden();
    await reader.keyboard.press("Control+2");
    await expect.poll(async () => (await state()).time).toBeGreaterThan(4);
    await reader.keyboard.press("Control+4");
    await expect.poll(state).toMatchObject({ paused: true });
    await reader.keyboard.press("Control+1");
    await expect.poll(state).toMatchObject({ time: 0 });
    // The checkbox counts bookmarks on this track. Its action depends on the exact time.
    await expect(bookmark).toHaveAccessibleName("Bookmark (Add)");
    await reader.keyboard.press("Control+b");
    await expect(bookmark).toHaveAccessibleName("Bookmark (Delete)");
    await reader.keyboard.press("Control+Shift+b");
    await expect(bookmarks.locator("ol > li")).toHaveCount(2);
    await reader.keyboard.press("Escape");
    await expect(bookmarks).toBeHidden();
    await reader.keyboard.press("Control+3");
    await expect.poll(state).toMatchObject({ time: 8 });
});

test("fixed-layout spreads zoom by menu and keyboard and return to fit", async ({ publication, desktop }) => {
    const reader = await publication("spread");
    await desktop.resize(reader, 1100, 700);
    const pages = reader.locator("webview");
    await expect(pages).toHaveCount(2);
    const fit = reader.getByRole("button", { name: "Fit Zoom" });
    await fit.click();
    await reader.getByRole("option", { name: "200%" }).click();
    await expect(reader.getByRole("button", { name: /200%.*Zoom/ })).toBeVisible();
    for (const [key, scale] of [["8", "190"], ["9", "200"]]) {
        await reader.keyboard.press("Control+" + key);
        await expect(reader.getByRole("button", { name: new RegExp(scale + "%.*Zoom") })).toBeVisible();
    }
    await reader.keyboard.press("Control+0");
    await expect(fit).toBeVisible();
    await expect.poll(async () => {
        const [left, right] = await Promise.all([pages.first().boundingBox(), pages.last().boundingBox()]);
        return left && right && Math.abs(left.x - right.x) >= Math.min(left.width, right.width) - 1;
    }).toBe(true);
    await reader.getByRole("button", { name: "Go forward", exact: true }).click();
    await expect(reader.locator("webview[src*='/page2.xhtml']")).toBeVisible();
    await checkPosition(reader, /Current page: 3\/3/);
    await reader.getByRole("button", { name: "Go backward", exact: true }).click();
    await expect(reader.locator("webview[src*='/page0.xhtml']")).toBeVisible();
});

test("paged Divina navigation announces the page and retains the selected spread mode", async ({ desktop }, info) => {
    const file = info.outputPath("panels.divina");
    await writeSelectionPublication(file, "panels");
    await desktop.importBook(file);
    const reader = await desktop.openBook("panels");
    await desktop.resize(reader, 1100, 700);
    await expect(reader.locator("canvas").first()).toBeVisible();
    const settings = reader.getByRole("button", { name: "Reader settings" });
    await settings.click();
    const single = reader.getByRole("radio", { name: "single", exact: true });
    await single.press("Space");
    await expect(single).toBeChecked();
    await reader.keyboard.press("Escape");
    await reader.keyboard.press("ArrowRight");
    await checkPosition(reader, /Current page: 2\/4/);
    const bookmark = reader.getByRole("checkbox", { name: /^Bookmark \(/ });
    await reader.keyboard.press("Control+b");
    await expect(bookmark).toBeChecked();
    await reader.keyboard.press("Control+Home");
    await checkPosition(reader, /Current page: 1\/4/);
    await expect(bookmark).not.toBeChecked();
    await reader.keyboard.press("Control+Shift+b");
    const notes = reader.getByRole("tabpanel", { name: "Bookmarks" });
    await notes.getByRole("button", { name: /Go to the content/ }).click();
    await expect(notes).toBeHidden();
    await checkPosition(reader, /Current page: 2\/4/);
    await expect(bookmark).toBeChecked();
    await settings.click();
    const double = reader.getByRole("radio", { name: "double", exact: true });
    await double.press("Space");
    await expect(double).toBeChecked();
    await reader.keyboard.press("Escape");
    await desktop.closeReader(reader);
    const reopened = await desktop.openBook("panels");
    await reopened.getByRole("button", { name: "Reader settings" }).click();
    await expect(reopened.getByRole("radio", { name: "double", exact: true })).toBeChecked();
});

test("Divina offers only supported modes and a reversible sound toggle", async ({ publication }) => {
    const reader = await publication("divina");
    await expect(reader.locator("canvas").first()).toBeVisible();
    await expect(reader.getByRole("checkbox", { name: "Annotation" })).toBeDisabled();
    const unmute = reader.getByRole("button", { name: "unmute audio", exact: true });
    await unmute.click();
    await reader.getByRole("button", { name: "mute audio", exact: true }).click();
    await expect(unmute).toBeVisible();
    await reader.getByRole("button", { name: "Reader settings" }).click();
    await expect(reader.getByRole("radio", { name: "scroll" })).toBeChecked();
    for (const name of ["single", "double", "guided"]) {
        await expect(reader.getByRole("radio", { name, exact: true })).toBeDisabled();
    }
});
