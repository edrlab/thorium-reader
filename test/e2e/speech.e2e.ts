import { expect } from "@playwright/test";
import { resolve } from "node:path";
import { openPreface } from "../accessibility/fixtures";
import { test } from "./fixtures";

test("choose voices per language, change highlighting and navigate speech by sentence", async ({ desktop }) => {
    await desktop.app.context().addInitScript(() => {
        if (!location.pathname.endsWith("/index_reader.html")) return;
        speechSynthesis.getVoices = () => [
            { name: "Aria US", lang: "en-US", voiceURI: "aria", localService: true, default: true },
            { name: "Emma UK", lang: "en-GB", voiceURI: "emma", localService: true, default: false },
            { name: "Luc FR", lang: "fr-FR", voiceURI: "luc", localService: true, default: false },
        ];
    });
    await desktop.app.evaluate(({ session }, filePath) => {
        session.fromPartition("persist:readium2pubwebview").registerPreloadScript({ type: "frame", filePath });
    }, resolve(__dirname, "silent-speech.cjs"));

    await desktop.importBook(resolve(__dirname, "../../projects/opds-progression/fixtures/accessible_epub_3.epub"));
    const reader = await desktop.openBook("Accessible EPUB 3");
    await openPreface(reader, desktop.app);
    const button = (name: string) => reader.getByRole("button", { name, exact: true });
    const choose = async (label: string, value: string) => {
        await button("Show suggestions " + label).click();
        await reader.getByRole("option", { name: value, exact: true }).click();
        await expect(reader.getByRole("combobox", { name: new RegExp(label) })).toHaveValue(value);
    };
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

    const spoken = () => reader.locator("webview[src*='/pr01.xhtml']").evaluate(el =>
        (el as Electron.WebviewTag).executeJavaScript("({ ...document.documentElement.dataset })"));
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
