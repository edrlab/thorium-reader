import { expect, type Page } from "@playwright/test";
import { expectPositionAnnouncement, test as base } from "./fixtures";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { box, expectBox, expectPx } from "./layout";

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

async function expectReadaloudPlaying(reader: Page, after = 0) {
    // The toolbar switches to Pause before the audio has finished loading.
    await expect(reader.getByRole("button", { name: "Pause Readaloud", exact: true })).toBeVisible();
    const audio = reader.locator("audio#R2_AUDIO_MO_ID");
    await expect.poll(() => audio.evaluate((el: HTMLAudioElement) =>
        el.paused || el.seeking || el.ended ? 0 : el.currentTime), {
        message: "Readaloud playback advances",
    }).toBeGreaterThan(after);
}

test("Readaloud expands around the play button and anchors its options to the headset", { tag: "@layout" }, async ({ publication, desktop }) => {
    const reader = await publication("overlay");
    await desktop.resize(reader, 1100, 700);
    await desktop.waitForChapter("page0.xhtml");
    const button = (name: string) => reader.getByRole("button", { name, exact: true });
    const activate = button("Activate Readaloud");
    const options = button("TTS options");
    const collapsed = await box(activate);
    await activate.click();
    await expectReadaloudPlaying(reader);
    await button("Pause Readaloud").click();
    await expect(async () => {
        const names = ["Stop Readaloud", "Previous Readaloud", "Play Readaloud", "Next Readaloud", "TTS options"];
        const buttons = await Promise.all(names.map(name => box(button(name))));
        buttons.forEach((rect, i) => {
            // Each 40px list item holds a 42px button, with 5px between list items.
            expectBox(names[i], rect, { x: 550 - 21 + (i - 2) * 45, y: 14, width: 42, height: 42 });
        });
    }).toPass({ timeout: 10_000 });
    const anchor = await box(options);
    await options.click();
    const dialog = reader.getByRole("dialog");
    await expect(async () => {
        const [panel, rate] = await Promise.all([
            box(dialog), box(dialog.getByRole("combobox", { name: /Readaloud playback rate/ })),
        ]);
        expectPx("Readaloud options center", panel.centerX, Math.min(anchor.centerX, 1100 - panel.width / 2));
        expectPx("Readaloud options top", panel.y, anchor.bottom);
        expectPx("Readaloud playback rate inset", rate.x - panel.x, 11 + 8 + 3);
        expectPx("Readaloud playback rate height", rate.height, 24);
    }).toPass({ timeout: 10_000 });
    await reader.keyboard.press("Escape");
    await button("Stop Readaloud").click();
    await expect(async () => {
        expectBox("Collapsed Readaloud", await box(activate), collapsed);
        expectPx("Collapsed headset", (await box(options)).centerX, collapsed.centerX + 45);
    }).toPass({ timeout: 10_000 });
});

async function startAndPauseReadaloud(reader: Page) {
    const button = (name: string) => reader.getByRole("button", { name, exact: true });
    const view = reader.locator("webview[src*='/page0.xhtml']");
    const audio = reader.locator("audio#R2_AUDIO_MO_ID");
    await expect(view).toBeVisible();
    await button("Activate Readaloud").click();
    await expectReadaloudPlaying(reader);
    await button("Pause Readaloud").click();
    await expect(button("Play Readaloud")).toBeVisible();
    await expect(audio).toHaveJSProperty("paused", true);
    const pausedAt = await audio.evaluate((el: HTMLAudioElement) => el.currentTime);
    return { audio, view, pausedAt };
}

test.fixme("TODO #4328: Readaloud stays paused after a late location report for the same fragment", async ({ publication, desktop }) => {
    const reader = await publication("overlay");
    await desktop.waitForChapter("page0.xhtml");
    const { audio, view, pausedAt } = await startAndPauseReadaloud(reader);
    // Replay a passive location report arriving from the guest after the user paused.
    await view.evaluate(element => element.dispatchEvent(Object.assign(new Event("ipc-message"), {
        channel: "R2_EVENT_MEDIA_OVERLAY_CLICK",
        args: [{ userInteract: false, textFragmentIDChain: ["heading", null, null] }],
    })));
    expect(await audio.evaluate((el: HTMLAudioElement) => ({
        paused: el.paused, time: el.currentTime, seeking: el.seeking,
    }))).toEqual({ paused: true, time: pausedAt, seeking: false });
    await expect(reader.getByRole("button", { name: "Play Readaloud", exact: true })).toBeVisible();
});

test("media overlays support playback, rate changes and custom highlighting", async ({ publication, desktop }) => {
    const reader = await publication("overlay");
    const button = (name: string) => reader.getByRole("button", { name, exact: true });
    await desktop.waitForChapter("page0.xhtml");
    const { audio, pausedAt } = await startAndPauseReadaloud(reader);
    await button("Play Readaloud").click();
    await expectReadaloudPlaying(reader, pausedAt);
    await button("Pause Readaloud").click();
    await expect(audio).toHaveJSProperty("paused", true);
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
    await test.step.skip("TODO #4328: changing Skippability must not restart Readaloud after Stop", async () => {
        await expect(button("Activate Readaloud")).toBeVisible();
        await expect(audio).toHaveJSProperty("paused", true);
    });
    await button("TTS options").click();
    await expect(rate).toHaveValue("1x");
    const tts = reader.getByRole("checkbox", { name: "Ignore pre-recorded audio, use TTS" });
    await tts.press("Space");
    await expect(tts).toBeChecked();
});

test("Readaloud keyboard controls start, pause, resume and stop playback", async ({ publication, desktop }) => {
    const reader = await publication("overlay");
    await desktop.waitForChapter("page0.xhtml");
    const button = (name: string) => reader.getByRole("button", { name, exact: true });
    const audio = reader.locator("audio#R2_AUDIO_MO_ID");
    await expect(button("Activate Readaloud")).toBeVisible();
    // The play shortcut ignores input until the guest reports its first reading location.
    await expectPositionAnnouncement(reader, "Progression = 1/1");
    await reader.keyboard.press("Control+2");
    await expectReadaloudPlaying(reader);
    await reader.keyboard.press("Control+2");
    await expect(button("Play Readaloud")).toBeVisible();
    await expect(audio).toHaveJSProperty("paused", true);
    const keyboardPausedAt = await audio.evaluate((el: HTMLAudioElement) => el.currentTime);
    await reader.keyboard.press("Control+2");
    await expectReadaloudPlaying(reader, keyboardPausedAt);
    await reader.keyboard.press("Control+4");
    await expect(button("Activate Readaloud")).toBeVisible();
});

test("audiobook transport, seek bar and rate stay centered inside the resized guest", { tag: "@layout" }, async ({ publication, desktop }) => {
    const reader = await publication("audiobook");
    const view = reader.locator("webview");
    await expect(view).toBeVisible();
    for (const [width, height] of [[1100, 700], [760, 640]]) {
        await desktop.resize(reader, width, height);
        await expect(async () => {
            expectBox("Audiobook guest", await box(view), { x: 0, y: 70, width, height: height - 114 });
            const rects = await view.evaluate(el => (el as Electron.WebviewTag).executeJavaScript(`(() => {
                const ids = ["section", "controls", "previous", "rewind", "playPause", "forward", "next", "slider", "rate"];
                return ids.map(id => document.getElementById("r2-audio-" + id).getBoundingClientRect().toJSON());
            })()`));
            const [section, controls, previous, rewind, play, forward, next, slider, rate] = rects;
            expectPx("Audio section center Y", section.y + section.height / 2, (height - 114) / 2);
            expectPx("Transport width", controls.width, 500);
            expectPx("Transport left edge", controls.x, width / 2 - 250);
            expectBox("Play / pause", play, { x: width / 2 - 30, y: controls.y, width: 60, height: 60 });
            expectBox("Previous track", previous, { x: controls.x, y: controls.y + 6, width: 48, height: 48 });
            expectBox("Next track", next, { x: controls.right - 48, y: controls.y + 6, width: 48, height: 48 });
            expectPx("Seek button symmetry", width / 2 - rewind.right, forward.x - width / 2);
            expectPx("Rewind alignment", rewind.y, previous.y);
            expectPx("Forward alignment", forward.y, next.y);
            expectPx("Rewind width", rewind.width, 48);
            expectPx("Forward width", forward.width, 48);
            expectPx("Seek bar left", slider.x, controls.x);
            expectPx("Seek bar right", slider.right, controls.right);
            expect(slider.y).toBeGreaterThanOrEqual(play.bottom);
            expectPx("Rate center below seek bar", rate.x + rate.width / 2, width / 2);
            expect(rate.y).toBeGreaterThan(slider.y);
        }).toPass({ timeout: 12_000 });
    }
});

async function seekPausedAudiobook(reader: Page) {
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
    return state;
}

test("audiobook controls pause, seek and adjust playback speed in the publication", async ({ publication }) => {
    const reader = await publication("audiobook");
    const state = await seekPausedAudiobook(reader);
    await reader.keyboard.press("Control+2");
    await expect.poll(async () => (await state()).time).toBeGreaterThan(4);
    await reader.keyboard.press("Control+4");
    await expect.poll(state).toMatchObject({ paused: true });
    await reader.keyboard.press("Control+b");
    await expect(reader.getByRole("checkbox", { name: /^Bookmark \(/ })).toBeChecked();
    await reader.keyboard.press("Control+1");
    await expect.poll(state).toMatchObject({ time: 0 });
    await reader.keyboard.press("Control+3");
    await expect.poll(state).toMatchObject({ time: 8 });
});

test.fixme("TODO #4313: bookmarks use the latest seek position while the audiobook is paused", async ({ publication }) => {
    const reader = await publication("audiobook");
    const state = await seekPausedAudiobook(reader);
    await checkPosition(reader, /50% \[.*04 \/ .*08\]/);
    const bookmark = reader.getByRole("checkbox", { name: /^Bookmark \(/ });
    await reader.keyboard.press("Control+b");
    await expect(bookmark).toBeChecked();
    await reader.keyboard.press("Control+Shift+b");
    const bookmarks = reader.getByRole("tabpanel", { name: "Bookmarks" });
    await expect(bookmarks.locator("ol > li")).toContainText(/04.*50%/);
    await reader.keyboard.press("Escape");
    await expect(bookmarks).toBeHidden();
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
});

async function zoomSpreadToDoubleSize(reader: Page) {
    for (let scale = 100; scale <= 200; scale += 10) {
        await reader.keyboard.press("Control+9");
        await expect(reader.getByRole("button", { name: new RegExp(scale + "%.*Zoom") })).toBeVisible();
    }
}

test("fixed-layout pages meet at the spine when fit changes from height to width", { tag: "@layout" }, async ({ publication, desktop }) => {
    const reader = await publication("spread");
    const left = reader.locator("webview[src*='/page0.xhtml']");
    const right = reader.locator("webview[src*='/page1.xhtml']");
    for (const [width, height] of [[1100, 700], [900, 780]]) {
        await desktop.resize(reader, width, height);
        await expect(async () => {
            const [frame, first, second] = await Promise.all([box(reader.locator("#publication_viewport")), box(left), box(right)]);
            expectBox("Fixed-layout viewport", frame, { x: 50, y: 70, width: width - 100, height: height - 114 });
            // Both XHTML pages declare a 400 × 600 viewport.
            const scale = Math.min(frame.height / 600, frame.width / 800);
            const page = { y: frame.centerY - 300 * scale, width: 400 * scale, height: 600 * scale };
            expectBox("Left page", first, { ...page, x: frame.centerX - page.width });
            expectBox("Right page", second, { ...page, x: frame.centerX });
            expectPx("Spread seam", first.right, second.x);
        }).toPass({ timeout: 12_000 });
    }
    await Promise.all([desktop.waitForChapter("page0.xhtml"), desktop.waitForChapter("page1.xhtml")]);
    const fit = reader.getByRole("button", { name: "Fit Zoom" });
    await expect(fit).toBeVisible();
    await zoomSpreadToDoubleSize(reader);
    await expect(async () => {
        const [first, second] = await Promise.all([box(left), box(right)]);
        expectPx("Zoomed page width", first.width, 800);
        expectPx("Zoomed page height", first.height, 1200);
        expectPx("Zoomed right page width", second.width, 800);
        expectPx("Zoomed right page height", second.height, 1200);
        expectPx("Zoomed page tops", second.y, first.y);
        // A non-overlay scrollbar can narrow the right page's 50% origin after zooming.
        const gutter = await left.evaluate(el => el.parentElement.offsetWidth - el.parentElement.clientWidth);
        const seam = second.x - first.right;
        const shift = Math.abs(seam) < Math.abs(seam + gutter / 2) ? 0 : -gutter / 2;
        expectPx("Zoomed spread seam", seam, shift);
    }).toPass({ timeout: 12_000 });
    await reader.keyboard.press("Control+0");
    await expect(fit).toBeVisible();
    await expect(async () => {
        expectBox("Refitted left page", await box(left), { x: 50, y: 103, width: 400, height: 600 });
        expectBox("Refitted right page", await box(right), { x: 450, y: 103, width: 400, height: 600 });
    }).toPass({ timeout: 12_000 });
});

test.fixme("TODO #4324: the fixed-layout zoom menu stays open through reader updates", async ({ publication, desktop }) => {
    const reader = await publication("spread");
    await desktop.resize(reader, 1100, 700);
    await desktop.resize(reader, 900, 780);
    const fit = reader.getByRole("button", { name: "Fit Zoom" });
    await fit.click();
    await reader.getByRole("option", { name: "200%" }).click();
    await expect(reader.getByRole("button", { name: /200%.*Zoom/ })).toBeVisible();
    await reader.keyboard.press("Control+0");
    await expect(fit).toBeVisible();
});

test("fixed-layout spreads zoom by keyboard and return to fit", async ({ publication, desktop }) => {
    const reader = await publication("spread");
    await desktop.resize(reader, 1100, 700);
    await Promise.all([desktop.waitForChapter("page0.xhtml"), desktop.waitForChapter("page1.xhtml")]);
    const pages = reader.locator("webview");
    await expect(pages).toHaveCount(2);
    const fit = reader.getByRole("button", { name: "Fit Zoom" });
    await expect(fit).toBeVisible();
    await test.step.skip("TODO #4324: select 200% from the zoom menu after both pages load", async () => {
        await fit.click();
        await reader.getByRole("option", { name: "200%" }).click();
        await expect(reader.getByRole("button", { name: /200%.*Zoom/ })).toBeVisible();
        await reader.keyboard.press("Control+0");
        await expect(fit).toBeVisible();
    });
    await zoomSpreadToDoubleSize(reader);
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

test("Divina keeps its canvas between the toolbar and footer through resizing and muting", { tag: "@layout" }, async ({ publication, desktop }) => {
    const reader = await publication("divina");
    const canvas = reader.locator("#publication_viewport canvas").first();
    await expect(canvas).toBeVisible();
    for (const [width, height, name, toggled] of [
        [1100, 700, "unmute audio", "mute audio"],
        [800, 640, "mute audio", "unmute audio"],
    ] as const) {
        await desktop.resize(reader, width, height);
        const sound = reader.getByRole("button", { name, exact: true });
        const anchor = await box(sound);
        await sound.click();
        await expect(async () => {
            const [toolbar, viewport, surface, toggle] = await Promise.all([
                box(reader.getByRole("navigation", { name: "toolbar" })), box(reader.locator("#publication_viewport")),
                box(canvas), box(reader.getByRole("button", { name: toggled, exact: true })),
            ]);
            expectBox("Sound toggle", toggle, anchor);
            expectPx("Sound toggle alignment", toggle.centerY, toolbar.centerY);
            expectBox("Divina viewport", viewport, { x: 0, y: toolbar.bottom, width, height: height - 114 });
            expectBox("Divina canvas", surface, viewport);
            expectPx("Footer clearance", height - surface.bottom, 44);
        }).toPass({ timeout: 10_000 });
    }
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
