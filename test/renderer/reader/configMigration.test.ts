import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { ipcRenderer } from "electron";
import type { ReaderConfig } from "readium-desktop/common/models/reader";
import { readerActions } from "readium-desktop/common/redux/actions";
import {
    readerConfigInitialState, readerConfigInitialStateAnnotation, readerConfigInitialStateReaderDockingMode,
    readerConfigInitialStateTTSMediaOverlay,
} from "readium-desktop/common/redux/states/reader";
import type { IReaderStateReader } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { createStoreFromDi } from "readium-desktop/renderer/reader/createStore";

jest.mock("electron", () => ({ ipcRenderer: { send: jest.fn() } }));
jest.mock("readium-desktop/common/services/translator", () => ({ getTranslator: jest.fn() }));
jest.mock("@r2-navigator-js/electron/renderer", () => ({
    TTSStateEnum: { STOPPED: "STOPPED" }, MediaOverlaysStateEnum: { STOPPED: "STOPPED" },
}));
// Keep the real store and sync middleware, without starting the guest or background tasks.
jest.mock("readium-desktop/renderer/reader/redux/sagas", () => ({ rootSaga: function* () { return; } }));

beforeEach(() => {
    jest.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
});

const voice = { name: "Emma", voiceURI: "emma", lang: "en-GB", default: false, localService: true };

function restore(config: Partial<ReaderConfig> & { ttsVoice?: SpeechSynthesisVoice }, r2Publication = { Spine: [{ Href: "chapter.xhtml" }] }) {
    const reader = { config, info: { r2Publication, publicationIdentifier: "book" } } as IReaderStateReader;
    return createStoreFromDi({ reader }).getState().reader.config;
}

test.each([
    { night: false, sepia: false, theme: "neutral" },
    { night: false, sepia: true, theme: "sepia" },
    { night: true, sepia: true, theme: "night" },
])("legacy theme flags night=$night and sepia=$sepia migrate once along with the singular voice", ({ night, sepia, theme }) => {
    const legacy = Object.freeze({ night, sepia, ttsVoice: voice, fontSize: "145%", paged: false });
    const config = restore(legacy);
    expect(config).toMatchObject({
        ...readerConfigInitialStateAnnotation,
        ...readerConfigInitialStateReaderDockingMode,
        ...readerConfigInitialStateTTSMediaOverlay,
        theme, night: false, sepia: false, ttsVoices: [voice], ttsVoice: null, fontSize: "145%", paged: false,
    });
    expect(ipcRenderer.send).toHaveBeenCalledWith("SYNC", expect.objectContaining({
        payload: { action: readerActions.setConfig.build(config) },
        sender: expect.objectContaining({ reader_pubId: "book" }),
    }));
    expect(restore(config)).toEqual(config);
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
});

test("restoring hidden highlights preserves the selected style, voice list and dock preferences", () => {
    const saved = {
        ...readerConfigInitialState, theme: "paper", annotation_defaultDrawView: "hide",
        annotation_defaultDrawType: "underline", annotation_popoverNotOpenOnNoteTaking: true,
        readerDockingMode: "left", readerMenuSection: "tab-annotation", ttsPlaybackRate: "1.5",
        ttsVoice: voice, ttsVoices: [{ ...voice, name: "Luc", voiceURI: "luc", lang: "fr-FR" }],
    } satisfies ReaderConfig & { ttsVoice: SpeechSynthesisVoice };
    expect(restore(saved)).toEqual({ ...saved, annotation_defaultDrawView: "annotation" });
    expect(readerConfigInitialState.ttsVoices).toEqual([]);
});

test("a legacy voice and EPUB settings tab migrate together without changing another publication's defaults", () => {
    const saved = { ...readerConfigInitialState, ttsVoice: voice, readerSettingsSection: "tab-display" };
    const pdf = restore(saved, { Spine: [{ Href: "chapter.PDF" }] });
    expect(pdf).toMatchObject({ readerSettingsSection: "tab-pdfzoom", ttsVoices: [voice] });
    const epub = restore(readerConfigInitialState);
    expect(epub).toMatchObject({ readerSettingsSection: "tab-display", ttsVoices: [] });
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
});
