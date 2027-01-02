import { expect, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { openPreface } from "../accessibility/fixtures";
import { test as base } from "./fixtures";
import { box, expectBox, expectPx } from "./layout";

const longVoice = "Microsoft Hazel - English (Great Britain)";

const test = base.extend<{ reader: Page }>({
    reader: async ({ desktop }, use) => {
        await desktop.app.context().addInitScript((voiceName) => {
            if (!location.pathname.endsWith("/index_reader.html")) return;
            speechSynthesis.getVoices = () => [
                { name: "Aria US", lang: "en-US", voiceURI: "aria", localService: true, default: true },
                { name: "Emma UK", lang: "en-GB", voiceURI: "emma", localService: true, default: false },
                { name: voiceName, lang: "en-GB", voiceURI: "hazel", localService: true, default: false },
                { name: "Luc FR", lang: "fr-FR", voiceURI: "luc", localService: true, default: false },
            ];
        }, longVoice);
        await desktop.app.evaluate(({ session }, filePath) => {
            session.fromPartition("persist:readium2pubwebview").registerPreloadScript({ type: "frame", filePath });
        }, resolve(__dirname, "silent-speech.cjs"));

        await desktop.importBook(resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub"));
        const reader = await desktop.openBook("Accessible EPUB 3");
        await openPreface(reader, desktop.app);
        await use(reader);
    },
});

function speechControls(reader: Page) {
    const button = (name: string) => reader.getByRole("button", { name, exact: true });
    const choose = async (label: string, value: string) => {
        await button("Show suggestions " + label).click();
        await reader.getByRole("option", { name: value, exact: true }).click();
        await expect(reader.getByRole("combobox", { name: new RegExp(label) })).toHaveValue(value);
    };
    const spoken = () => reader.locator("webview[src*='/pr01.xhtml']").evaluate(el =>
        (el as Electron.WebviewTag).executeJavaScript("({ ...document.documentElement.dataset })"));
    return { button, choose, spoken };
}

test("choose voices per language, change highlighting and navigate speech by sentence", async ({ reader }) => {
    const { button, choose, spoken } = speechControls(reader);
    await button("TTS options").click();
    await choose("TTS language", "French");
    const voice = reader.getByRole("combobox", { name: /TTS voice/ });
    await expect(voice).toHaveValue("Luc FR");
    await choose("TTS language", "English");
    await choose("TTS voice", "Emma UK");
    await choose("TTS playback rate", "1.5x");
    await choose("TTS highlight style", "Mask, Word Outline");
    for (const name of ["ttscolorpick", "ttscolorpickword"]) {
        const color = reader.locator(`input[name="${name}"]:not(:checked)`).first();
        const value = await color.getAttribute("value");
        await color.press("Space");
        await expect(reader.locator(`input[name="${name}"]:checked`)).toHaveValue(value);
    }
    await reader.keyboard.press("Escape");
    await button("TTS options").click();
    await expect(voice).toHaveValue("Emma UK");
    await reader.keyboard.press("Escape");

    await expect.poll(spoken).toMatchObject({ silentSpeech: "ready" });
    await button("Activate Text To Speech (TTS)").click();
    await expect.poll(spoken).toMatchObject({ spoken: expect.stringMatching(/Preface/i), rate: "1.5" });
    await button("Next TTS").click();
    await expect.poll(spoken).toMatchObject({ spoken: expect.stringMatching(/^(?!Preface).+/i) });
    await button("Previous TTS").click();
    await expect.poll(spoken).toMatchObject({ spoken: expect.stringMatching(/Preface/i) });
    for (const modifier of ["Control", "Control+Alt+Shift"]) {
        await reader.keyboard.press(modifier + "+3");
        await expect.poll(spoken).toMatchObject({ spoken: expect.stringMatching(/^(?!Preface).+/i) });
        await reader.keyboard.press(modifier + "+1");
        await expect.poll(spoken).toMatchObject({ spoken: expect.stringMatching(/Preface/i) });
    }
    await reader.keyboard.press("Control+2");
    await expect(button("Play TTS")).toBeVisible();
    await button("Play TTS").click();
    await expect(button("Pause TTS")).toBeVisible();
    await button("Pause TTS").click();
    await reader.keyboard.press("Control+2");
    await expect(button("Pause TTS")).toBeVisible();
    await reader.keyboard.press("Control+4");
    await expect(button("Activate Text To Speech (TTS)")).toBeVisible();
    await expect.poll(spoken).not.toHaveProperty("spoken");
    await reader.keyboard.press("Control+6");
    await reader.keyboard.press("Control+2");
    await expect.poll(async () => Number((await spoken()).rate)).toBeCloseTo(1.6);
    await reader.keyboard.press("Control+7");
    await expect.poll(spoken).toMatchObject({ rate: "1" });
});

test("TTS playback stays centered through sentence changes, pause, resume and stop", { tag: "@layout" }, async ({ desktop, reader }) => {
    const { button, choose, spoken } = speechControls(reader);
    await desktop.resize(reader, 1100, 700);
    await expect.poll(spoken).toMatchObject({ silentSpeech: "ready" });
    const activate = button("Activate Text To Speech (TTS)");
    const options = button("TTS options");
    const [start, headset] = await Promise.all([box(activate), box(options)]);
    expectPx("Collapsed TTS center", (start.centerX + headset.centerX) / 2, 550);
    expectPx("Collapsed TTS spacing", headset.centerX - start.centerX, 45);
    await options.click();
    const dialog = reader.getByRole("dialog");
    const rate = dialog.getByRole("combobox", { name: /TTS playback rate/ });
    await expect(async () => {
        const [panel, speed] = await Promise.all([box(dialog), box(rate)]);
        expectPx("TTS options anchor", panel.centerX, headset.centerX);
        expectPx("TTS options top", panel.y, headset.bottom);
        expectPx("Playback rate inset", speed.x - panel.x, 22);
        expectPx("Playback rate height", speed.height, 24);
    }).toPass({ timeout: 10_000 });
    const originalRate = await box(rate);
    await choose("TTS playback rate", "1.5x");
    expectBox("Updated playback rate", await box(rate), originalRate);
    await reader.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    const checkToolbar = async (action: "Play" | "Pause") => {
        const names = ["Stop TTS", "Previous TTS", action + " TTS", "Next TTS", "TTS options"];
        await expect(async () => {
            const controls = await Promise.all(names.map(name => box(button(name))));
            controls.forEach((rect, i) => expectBox(names[i], rect, {
                x: 550 - 21 + (i - 2) * 45, y: 14, width: 42, height: 42,
            }));
        }).toPass({ timeout: 10_000 });
    };
    await activate.click();
    await expect.poll(spoken).toMatchObject({ spoken: expect.stringMatching(/Preface/i), rate: "1.5" });
    await checkToolbar("Pause");
    await button("Next TTS").click();
    await expect.poll(spoken).toMatchObject({ spoken: expect.stringMatching(/^(?!Preface).+/i), rate: "1.5" });
    await button("Pause TTS").click();
    await checkToolbar("Play");
    await button("Play TTS").click();
    await checkToolbar("Pause");
    await button("Stop TTS").click();
    await expect.poll(spoken).not.toHaveProperty("spoken");
    await expect(async () => {
        expectBox("Restored speech button", await box(activate), start);
        expectBox("Restored headset", await box(options), headset);
    }).toPass({ timeout: 10_000 });
});

test("the full TTS voice name remains visible beside the suggestions button after resizing", { tag: "@layout" }, async ({ desktop, reader }) => {
    const { button, choose } = speechControls(reader);
    await desktop.resize(reader, 1280, 800);
    await button("TTS options").click();
    await choose("TTS voice", longVoice);
    const voice = reader.getByRole("combobox", { name: "TTS voice" });
    const arrow = button("Show suggestions TTS voice");
    const win = await desktop.app.browserWindow(reader);
    await win.evaluate(window => window.setContentSize(1024, 768));
    await expect.poll(() => reader.evaluate(() => [innerWidth, innerHeight])).toEqual([1024, 768]);
    await expect(voice).toHaveValue(longVoice);
    await expect(voice).toBeInViewport({ ratio: 0.99 });
    await expect(async () => {
        const [field, toggle] = await Promise.all([box(voice), box(arrow)]);
        expect(field.right).toBeLessThanOrEqual(toggle.x);
        expect(await voice.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 10_000 });
});

test("TTS language and voice lists stay anchored across language changes and resizing", { tag: "@layout" }, async ({ desktop, reader }) => {
    const { button } = speechControls(reader);
    const field = (name: string) => reader.getByRole("combobox", { name: new RegExp(name) });
    const group = (name: string) => reader.locator(".my_combobox_container").filter({ has: field(name) });
    const select = async (name: string, value: string) => {
        const trigger = button("Show suggestions " + name);
        const [frame, input, arrow] = await Promise.all([box(group(name)), box(field(name)), box(trigger)]);
        expectPx(name + " height", frame.height, 30);
        expectPx(name + " input inset", input.x - frame.x, 3);
        expectPx(name + " arrow inset", frame.right - arrow.right, 11);
        expectPx(name + " arrow center", arrow.centerY, input.centerY);
        await trigger.click();
        const option = reader.getByRole("option", { name: value, exact: true });
        await expect(option).toBeVisible();
        await expect(async () => {
            const [popup, row] = await Promise.all([box(reader.locator('[data-trigger="ComboBox"]')), box(option)]);
            expectPx(name + " list left", popup.x, frame.x);
            expectPx(name + " list gap", popup.y - frame.bottom, 8);
            expectPx(name + " row inset", row.x - popup.x, 1);
            expectPx(name + " list width", popup.width, frame.width);
            expectPx(name + " row width", row.width, frame.width - 2);
        }).toPass({ timeout: 10_000 });
        await option.click();
        await expect(field(name)).toHaveValue(value);
        expectBox(name + " after selection", await box(group(name)), frame);
    };
    for (const width of [1100, 900]) {
        await desktop.resize(reader, width, 740);
        await button("TTS options").click();
        const [language, voice] = await Promise.all([box(group("TTS language")), box(group("TTS voice"))]);
        expectPx("Voice field width", voice.width, width === 1100 ? 340 : 280);
        expectPx("Voice column left", voice.x, language.x);
        expectPx("Voice column right", voice.right, language.right);
        expect(voice.y).toBeGreaterThan(language.bottom);
        if (width === 1100) {
            await select("TTS language", "French");
            await expect(field("TTS voice")).toHaveValue("Luc FR");
        } else {
            await expect(field("TTS voice")).toHaveValue("Luc FR");
            await select("TTS language", "English");
            await expect(field("TTS voice")).toHaveValue("Aria US");
            await select("TTS voice", "Emma UK");
        }
        await reader.keyboard.press("Escape");
        await expect(reader.getByRole("dialog")).toBeHidden();
    }
});

test("TTS sentence and word colors stay aligned when opening the highlight preview", { tag: "@layout" }, async ({ desktop, reader }) => {
    const { button, choose } = speechControls(reader);
    await desktop.resize(reader, 1100, 780);
    await button("TTS options").click();
    await choose("TTS highlight style", "Mask, Word Outline");
    const dialog = reader.getByRole("dialog");
    const style = dialog.locator(".my_combobox_container").filter({
        has: reader.getByRole("combobox", { name: /TTS highlight style/ }),
    });
    const palettes = dialog.locator('.colorPicker[role="radiogroup"]');
    await expect(palettes).toHaveCount(2);
    for (const [i, name] of ["ttscolorpick", "ttscolorpickword"].entries()) {
        const palette = palettes.nth(i);
        const color = palette.locator(`input[name="${name}"]`).nth(i === 0 ? 3 : 7);
        await color.press("Space");
        await expect(color).toBeChecked();
        await expect(palette.locator("input:checked + label svg")).toBeVisible();
        const labels = palette.locator("label");
        await expect(labels).toHaveCount(9);
        const frame = await box(palette);
        expectPx(name + " left", frame.x, (await box(style)).x);
        expectPx(name + " palette width", frame.width, 257);
        expectPx(name + " palette height", frame.height, 33);
        const swatches = await Promise.all((await labels.all()).map(box));
        swatches.forEach((rect, index) => expectBox(name + " swatch " + index, rect, {
            x: frame.x + 3 + index * 28, y: frame.y + 3, width: 27, height: 27,
        }));
    }
    const [sentence, word] = await Promise.all([box(palettes.first()), box(palettes.last())]);
    expect(word.y).toBeGreaterThan(sentence.bottom);
    const summary = dialog.locator("summary");
    const preview = dialog.locator("details > div");
    await summary.click();
    await expect(preview).toBeVisible();
    await expect(async () => {
        const [title, sample, main, secondary] = await Promise.all([
            box(summary), box(preview), box(palettes.first()), box(palettes.last()),
        ]);
        expectPx("Preview left", sample.x, title.x);
        expectPx("Preview width", sample.width, title.width);
        expectPx("Preview gap", sample.y - title.bottom, 6);
        expectBox("Sentence colors above preview", main, sentence);
        expectBox("Word colors above preview", secondary, word);
    }).toPass({ timeout: 10_000 });
    await summary.click();
    await expect(preview).toBeHidden();
});
