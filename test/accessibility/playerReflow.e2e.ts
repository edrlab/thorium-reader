import { expect } from "@playwright/test";
import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import { openPreface, setAppZoom, test } from "./fixtures";

test("playback shortcuts follow the help button when the TTS panel reflows", async ({ app, reader }) => {
    await openPreface(reader, app);
    const win = await app.browserWindow(reader);
    await win.evaluate((window) => window.setContentSize(1280, 800));
    await reader.getByRole("button", { name: "TTS options" }).press("Enter");
    const help = reader.getByRole("button", { name: /^TTS playback rate/ });
    const tooltip = reader.locator(".tooltipKeyboardShortcut[data-placement]").filter({ hasText: "Reset audio speed" });
    await expect(tooltip).toBeVisible();
    for (const zoom of [1, 2, 3, 4]) {
        await win.evaluate((window, factor) => {
            window.setContentSize(1024, 768);
            window.webContents.setZoomFactor(factor);
        }, zoom);
        await expect.poll(() => reader.evaluate(() => window.innerWidth)).toBe(Math.floor(1024 / zoom));
        await expect.poll(async () => {
            const trigger = await help.boundingBox();
            const arrow = await tooltip.locator(".react-aria-OverlayArrow").boundingBox();
            return Math.abs(trigger.x + trigger.width / 2 - arrow.x - arrow.width / 2);
        }).toBeLessThan(1);
        await expect(tooltip.getByText("Increase audio speed", { exact: true })).toBeInViewport({ ratio: 0.99 });
        if (zoom === 1) {
            const label = await reader.getByText("Skippability", { exact: true }).boundingBox();
            const box = await tooltip.boundingBox();
            expect(box.x + box.width).toBeLessThanOrEqual(label.x);
        }
    }
});

for (const zoom of [2, 4] as const) {
    test(`TTS playback and voice controls reflow at ${zoom * 100}% zoom`, async ({ app, reader }) => {
        await openPreface(reader, app);
        await setAppZoom(app, reader, zoom);
        const options = reader.getByRole("button", { name: "TTS options" });
        await reader.getByRole("button", { name: "Activate Text To Speech (TTS)" }).press("Tab");
        await expect(options).toBeFocused();
        await expect(options).toBeInViewport({ ratio: 0.98 });
        await options.press("Enter");
        const rate = reader.getByRole("combobox", { name: "TTS playback rate" });
        const dialog = reader.getByRole("dialog").filter({ has: rate });
        await expect(dialog).toBeInViewport({ ratio: 0.99 });
        await expect(rate).toBeInViewport({ ratio: 0.98 });
        const initialRate = await rate.inputValue();
        await rate.press("ArrowDown");
        const list = reader.getByRole("listbox");
        const popup = reader.locator('[data-trigger="ComboBox"]').filter({ has: list });
        await expect(popup).toBeInViewport({ ratio: 0.99 });
        await reader.keyboard.press("ArrowDown");
        const nextRate = list.locator("[data-focused]");
        await expect(nextRate).toBeInViewport({ ratio: 0.95 });
        const selectedRate = await nextRate.innerText();
        expect(selectedRate).not.toBe(initialRate);
        await reader.keyboard.press("Enter");
        await expect(rate).toHaveValue(selectedRate);
        for (const name of ["TTS language", "TTS voice"]) {
            await reader.keyboard.press("Tab");
            const field = reader.getByRole("combobox", { name });
            await expect(field).toBeFocused();
            await expect(field).toBeInViewport({ ratio: 0.98 });
            const current = await field.inputValue();
            if (!(await field.locator("..").locator("button").count())) {
                // Some Linux installations have no system speech voices.
                expect(await reader.evaluate(() => speechSynthesis.getVoices().length)).toBe(0);
                await expect(field).toHaveAttribute("aria-expanded", "false");
                continue;
            }
            await reader.keyboard.press("ArrowDown");
            await expect(field).toHaveAttribute("aria-expanded", "true");
            await expect(popup).toBeInViewport({ ratio: 0.99 });
            const active = list.locator('[role="option"][data-focused]');
            await expect(active).toBeInViewport({ ratio: 0.95 });
            await expect(active).toHaveAccessibleName(/\S/);
            await expect(field).toHaveAttribute("aria-activedescendant", await active.getAttribute("id"));
            await reader.keyboard.press("Escape");
            await expect(list).toBeHidden();
            await expect(field).toBeFocused();
            await expect(field).toHaveValue(current);
            await expect(dialog).toBeVisible();
            if (name === "TTS voice") {
                await reader.keyboard.press("ArrowDown");
                await reader.keyboard.press("ArrowDown");
                await expect(active).toBeInViewport({ ratio: 0.95 });
                const voice = await active.innerText();
                await reader.keyboard.press("Enter");
                await expect(field).toHaveValue(voice);
                await expect(field).toBeFocused();
            }
        }
        const preview = dialog.locator("summary");
        await preview.press("Space");
        await expect(dialog.locator("details")).toHaveJSProperty("open", true);
        await expect(preview).toBeInViewport({ ratio: 0.95 });
        expect(await dialog.locator(".Tts_popover_container").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    });
}

const duration = 90;

async function writeWithSilentTrack(book: ZipFile, path: string) {
    // 8 kHz mono PCM, 16 bits per sample.
    const wav = Buffer.alloc(44 + 16000 * duration);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24);
    wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    book.addBuffer(wav, "silence.wav");
    book.end();
    await pipeline(book.outputStream, createWriteStream(path));
}

test.describe("EPUB media overlays", () => {
    test.use({
        publicationPath: async ({}, use, info) => {
            const path = info.outputPath("readaloud.epub");
            const book = new ZipFile();
            book.addBuffer(Buffer.from("application/epub+zip"), "mimetype", { compress: false });
            book.addBuffer(Buffer.from(`<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
                <rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles>
            </container>`), "META-INF/container.xml");
            book.addBuffer(Buffer.from(`<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
                <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                    <dc:identifier id="id">voice-example</dc:identifier><dc:title>Readaloud</dc:title><dc:language>en</dc:language>
                    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
                </metadata>
                <manifest>
                    <item id="text" href="chapter.xhtml" media-type="application/xhtml+xml" media-overlay="mo"/>
                    <item id="mo" href="chapter.smil" media-type="application/smil+xml"/>
                    <item id="track" href="silence.wav" media-type="audio/wav"/>
                </manifest>
                <spine><itemref idref="text"/></spine>
            </package>`), "package.opf");
            book.addBuffer(Buffer.from(`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter</title></head>
                <body><p id="part">One chapter with recorded narration.</p></body></html>`), "chapter.xhtml");
            book.addBuffer(Buffer.from(`<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body><par>
                <text src="chapter.xhtml#part"/><audio src="silence.wav" clipBegin="0s" clipEnd="${duration}s"/>
            </par></body></smil>`), "chapter.smil");
            await writeWithSilentTrack(book, path);
            await use(path);
        },
    });

    test("active playback toolbar stays visible at 200% and 400%", async ({ reader, app }) => {
        await expect(reader.locator("webview").first()).toBeVisible();
        await reader.getByRole("button", { name: "Activate Readaloud" }).press("Enter");
        const pause = reader.getByRole("button", { name: "Pause Readaloud" });
        await expect(pause).toBeVisible();
        await expect.poll(() => reader.locator("audio").evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0);
        const stop = reader.getByRole("button", { name: "Stop Readaloud" });
        for (const zoom of [2, 4] as const) {
            await setAppZoom(app, reader, zoom);
            await stop.focus();
            await expect(stop).toBeInViewport({ ratio: 0.98 });
            for (const name of ["Previous Readaloud", "Pause Readaloud", "Next Readaloud", "TTS options"]) {
                await reader.keyboard.press("Tab");
                const button = reader.getByRole("button", { name, exact: true });
                await expect(button).toBeFocused();
                await expect(button).toBeInViewport({ ratio: 0.98 });
            }
        }
        await pause.press("Enter");
        const play = reader.getByRole("button", { name: "Play Readaloud" });
        await expect(play).toBeInViewport({ ratio: 0.98 });

        // Zoom sends an asynchronous location update from the publication after the toolbar resizes.
        const locationUpdate = await reader.locator("webview").first().evaluateHandle(webview => ({
            received: new Promise<void>(resolve => {
                const receive = (event: Event) => {
                    const { channel, args } = event as Electron.IpcMessageEvent;
                    if (channel === "R2_EVENT_MEDIA_OVERLAY_CLICK" && !args[0].userInteract) {
                        webview.removeEventListener("ipc-message", receive);
                        resolve();
                    }
                };
                webview.addEventListener("ipc-message", receive);
            }),
        }));
        await setAppZoom(app, reader, 2);
        await locationUpdate.evaluate(update => update.received);
        await locationUpdate.dispose();
        await expect(play).toBeInViewport({ ratio: 0.98 });
        await expect(reader.locator("audio")).toHaveJSProperty("paused", true);
        await play.press("Enter");
        await expect(pause).toBeInViewport({ ratio: 0.98 });
        await expect(reader.locator("audio")).toHaveJSProperty("paused", false);
        await stop.press("Enter");
        await expect(reader.getByRole("button", { name: "Activate Readaloud" })).toBeVisible();
    });
});

test.describe("Audiobook player", () => {
    test.use({
        publicationPath: async ({}, use, info) => {
            const path = info.outputPath("player.audiobook");
            const book = new ZipFile();
            book.addBuffer(Buffer.from(JSON.stringify({
                "@context": "https://readium.org/webpub-manifest/context.jsonld",
                metadata: { "@type": "https://schema.org/Audiobook", title: "Audio sample", duration, language: "en" },
                readingOrder: [{ href: "silence.wav", type: "audio/wav", title: "Chapter one", duration }],
                resources: [{ rel: "cover", href: "cover.png", type: "image/png", width: 260, height: 400 }],
            })), "manifest.json");
            book.addFile(join(__dirname, "../customization/profile/thorium_university_press/publications/moby.png"), "cover.png");
            await writeWithSilentTrack(book, path);
            await use(path);
        },
    });
    test("all playback controls stay on screen and in the tab order at 200% and 400%", async ({ reader, app }) => {
        const view = reader.locator("webview").first();
        await expect(view).toBeVisible();
        const findGuest = () => app.evaluate(({ webContents }) => webContents.getAllWebContents()
            .find((wc) => wc.getType() === "webview" && wc.getURL().startsWith("data:") && !wc.isLoading())?.id);
        await expect.poll(findGuest).toBeTruthy();
        const guestId = await findGuest();
        const state = () => app.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript(
            `({
                width: innerWidth, height: innerHeight, focused: document.activeElement.id,
                paused: document.querySelector("audio").paused,
                coverLoaded: document.querySelector("#r2-audio-cover")?.naturalHeight > 0,
                clipped: Array.from(document.querySelectorAll("#r2-audio-controls > *")).filter(el => {
                    const r = el.getBoundingClientRect();
                    return !r.width || !r.height || r.left < 0 || r.right > document.documentElement.clientWidth ||
                        r.top < 0 || r.bottom > innerHeight || getComputedStyle(el).visibility === "hidden";
                }).map(el => el.id)
            })`), guestId);
        const press = (keyCode: string) => app.evaluate(({ webContents }, { id, key }) => {
            const guest = webContents.fromId(id);
            guest.sendInputEvent({ type: "keyDown", keyCode: key });
            guest.sendInputEvent({ type: "keyUp", keyCode: key });
        }, { id: guestId, key: keyCode });
        for (const zoom of [2, 4] as const) {
            await setAppZoom(app, reader, zoom);
            const { height } = await view.boundingBox();
            await expect.poll(state).toMatchObject({ width: 1280 / zoom, height: Math.round(height), coverLoaded: true, clipped: [] });
            await reader.getByRole("button", { name: "Zen mode", exact: true }).press("Tab");
            for (const control of ["previous", "rewind", "playPause", "forward", "next", "slider", "time", "percent", "rate"]) {
                await expect.poll(state).toMatchObject({ focused: "r2-audio-" + control, clipped: [] });
                if (control === "playPause") {
                    const { paused } = await state();
                    await press("Space");
                    await expect.poll(state).toMatchObject({ paused: !paused });
                }
                await press("Tab");
            }
            const cover = await app.evaluate(({ webContents }, id) => webContents.fromId(id)?.executeJavaScript(
                `(() => {
                    const image = document.querySelector("#r2-audio-cover");
                    image.scrollIntoView({ block: "end", behavior: "instant" });
                    const rect = image.getBoundingClientRect();
                    window.scrollTo({ top: 0, behavior: "instant" });
                    return { width: rect.width, height: rect.height, bottom: rect.bottom };
                })()`), guestId);
            expect(cover.width).toBeGreaterThan(0);
            expect(cover.height).toBeGreaterThan(0);
            expect(cover.bottom).toBeGreaterThan(0);
            expect(cover.bottom).toBeLessThanOrEqual(height + 1);
        }
    });
});
