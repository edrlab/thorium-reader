import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { HighlightDrawTypeNONE } from "@r2-navigator-js/electron/common/highlight";
import * as nav from "@r2-navigator-js/electron/renderer";
import { applyMiddleware, legacy_createStore as createStore } from "redux";
import createSagaMiddleware, { type Task } from "redux-saga";
import { DialogTypeName } from "readium-desktop/common/models/dialog";
import { DockTypeName } from "readium-desktop/common/models/dock";
import { dialogActions, readerActions, toastActions, winCommonActions } from "readium-desktop/common/redux/actions";
import { getResourceCache } from "readium-desktop/common/redux/sagas/resourceCache";
import type { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";
import { EDrawType, type INoteState } from "readium-desktop/common/redux/states/renderer/note";
import {
    readerLocalActionAnnotations as annotations, readerLocalActionReader as playback,
    readerLocalActionSetTransientConfig as transient,
} from "readium-desktop/renderer/reader/redux/actions";
import { rootReducer } from "readium-desktop/renderer/reader/redux/reducers";
import { saga as configSaga } from "readium-desktop/renderer/reader/redux/sagas/readerConfig";
import { saga as noteSaga } from "readium-desktop/renderer/reader/redux/sagas/note";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({ ipcRenderer: { send: jest.fn() } }));
jest.mock("readium-desktop/renderer/reader/createStore", () => ({}));
jest.mock("readium-desktop/renderer/common/analytics", () => ({ logEvent: jest.fn() }));
jest.mock("readium-desktop/common/redux/sagas/resourceCache", () => ({ getResourceCache: jest.fn() }));
jest.mock("readium-desktop/common/services/translator", () => ({ getTranslator: () => ({ __: (key: string) => key }) }));
jest.mock("@r2-navigator-js/electron/renderer/highlight", () => ({ enablePageBreakMarginIndicators: jest.fn() }));
jest.mock("@r2-navigator-js/electron/renderer", () => ({
    TTSStateEnum: { PLAYING: "PLAYING", STOPPED: "STOPPED" },
    MediaOverlaysStateEnum: { PLAYING: "PLAYING", PAUSED: "PAUSED", STOPPED: "STOPPED" },
    mediaOverlaysPause: jest.fn(), mediaOverlaysResume: jest.fn(), mediaOverlaysPlay: jest.fn(), mediaOverlaysStop: jest.fn(),
    mediaOverlaysUseTTSHighlights: jest.fn(), mediaOverlaysEnableCaptionsMode: jest.fn(), mediaOverlaysEnableSkippability: jest.fn(),
    ttsPlay: jest.fn(), ttsStop: jest.fn(), ttsSentenceDetectionEnable: jest.fn(), ttsOverlayEnable: jest.fn(),
    ttsHighlightStyle: jest.fn(), ttsSkippabilityEnable: jest.fn(), ttsAndMediaOverlaysManualPlayNext: jest.fn(),
    isCurrentReadingSelection: jest.fn(), captureReadingSelection: jest.fn(), highlightsDrawMargin: jest.fn(),
    readiumCssUpdate: jest.fn(), reloadContent: jest.fn(),
}));

const watchers: Task[] = [];
const configure = readerActions.setConfig.build;
const location = {
    locator: { href: "chapter.xhtml", title: "Chapter one", locations: { cssSelector: "#heading" } },
    secondWebViewHref: "next.xhtml",
} as MiniLocatorExtended;
const bookmark: INoteState = {
    group: "bookmark", uuid: "saved", created: 1, index: 1, color: { red: 10, green: 20, blue: 30 },
    drawType: EDrawType.bookmark, locatorExtended: location,
};

beforeEach(() => {
    jest.useFakeTimers();
});
afterEach(async () => {
    watchers.splice(0).forEach(task => task.cancel());
    await jest.runOnlyPendingTimersAsync();
    jest.useRealTimers();
    jest.resetAllMocks();
});

async function openReader({ note = [], lock = false }: { note?: INoteState[]; lock?: boolean } = {}) {
    const middleware = createSagaMiddleware();
    const reducer = rootReducer();
    const initial = reducer(undefined, { type: "@@INIT" });
    const info = {
        ...initial.reader.info, publicationIdentifier: "book", publicationView: { ...initial.reader.info?.publicationView },
        navigator: { r2PublicationHasMediaOverlays: true },
    };
    const store = createStore(reducer, {
        ...initial, reader: { ...initial.reader, note, info, lock },
    }, applyMiddleware(middleware));
    watchers.push(...await middleware.run(function* () {
        const config: Task[] = yield configSaga();
        const notes: Task[] = yield noteSaga();
        return [...config, ...notes];
    }).toPromise<Task[]>());
    return store;
}

test("sentence and overlay changes restart speech once with the selected voice and speed", async () => {
    const { dispatch } = await openReader();
    const voices = [{ name: "Emma", voiceURI: "emma", lang: "en-GB", default: false, localService: true }];
    dispatch(configure({ mediaOverlaysIgnoreAndUseTTS: true, ttsVoices: voices, ttsPlaybackRate: "1.25" }));
    dispatch(playback.setTTSState.build(nav.TTSStateEnum.PLAYING));
    dispatch(configure({ ttsEnableSentenceDetection: false, ttsEnableOverlayMode: true }));
    expect(nav.ttsSentenceDetectionEnable).toHaveBeenCalledWith(false);
    expect(nav.ttsOverlayEnable).toHaveBeenCalledWith(true);
    expect(nav.ttsStop).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(499);
    expect(nav.ttsPlay).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(jest.mocked(nav.ttsPlay).mock.calls).toEqual([[1.25, voices]]);
    dispatch(configure({ mediaOverlaysIgnoreAndUseTTS: false }));
    jest.runOnlyPendingTimers();
    expect(nav.ttsStop).toHaveBeenCalledTimes(2);
    expect(nav.ttsPlay).toHaveBeenCalledTimes(1);
    expect(nav.mediaOverlaysPlay).not.toHaveBeenCalled();
});

test.each([
    playback.setTTSState.build(nav.TTSStateEnum.PLAYING),
    playback.setMediaOverlayState.build(nav.MediaOverlaysStateEnum.PLAYING),
])("restoring footnotes before a stop notification cannot restart audio ($type)", async (playing) => {
    const { dispatch } = await openReader();
    dispatch(configure({ noFootnotes: true }));
    dispatch(playing);
    dispatch(configure({ noFootnotes: false }));
    jest.runOnlyPendingTimers();
    expect(nav.ttsStop).not.toHaveBeenCalled();
    expect(nav.ttsPlay).not.toHaveBeenCalled();
    expect(nav.mediaOverlaysPause).not.toHaveBeenCalled();
    expect(nav.mediaOverlaysResume).not.toHaveBeenCalled();
});

test("moving an open editor between a dock and dialog preserves its target without interrupting playback", async () => {
    const { dispatch, getState } = await openReader();
    const data = { id: "annotation", edit: true };
    dispatch(dialogActions.openRequest.build(DialogTypeName.ReaderMenu, data));
    dispatch(playback.setTTSState.build(nav.TTSStateEnum.PLAYING));
    dispatch(configure({ readerDockingMode: "right" }));
    expect(getState().dialog.open).toBe(false);
    expect(getState().dock).toEqual({ type: DockTypeName.ReaderMenu, open: true, data });
    dispatch(configure({ readerDockingMode: "full" }));
    expect(getState().dock.open).toBe(false);
    expect(getState().dialog).toEqual({ type: DialogTypeName.ReaderMenu, open: true, data });
    expect(nav.ttsStop).not.toHaveBeenCalled();
    expect(nav.readiumCssUpdate).not.toHaveBeenCalled();
});

test("captions and skippability pause a playing narration once and leave paused narration alone", async () => {
    const { dispatch } = await openReader();
    dispatch(playback.setMediaOverlayState.build(nav.MediaOverlaysStateEnum.PLAYING));
    dispatch(configure({
        mediaOverlaysEnableCaptionsMode: true, mediaOverlaysEnableSkippability: false, ttsAndMediaOverlaysDisableContinuousPlay: true,
    }));
    expect(nav.ttsAndMediaOverlaysManualPlayNext).toHaveBeenCalledWith(true);
    expect(nav.mediaOverlaysEnableCaptionsMode).toHaveBeenCalledWith(true);
    expect(nav.mediaOverlaysEnableSkippability).toHaveBeenCalledWith(false);
    expect(nav.ttsSkippabilityEnable).toHaveBeenCalledWith(false);
    expect(nav.mediaOverlaysPause).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(499);
    expect(nav.mediaOverlaysResume).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(nav.mediaOverlaysResume).toHaveBeenCalledTimes(1);
    dispatch(playback.setMediaOverlayState.build(nav.MediaOverlaysStateEnum.PAUSED));
    dispatch(configure({ mediaOverlaysEnableCaptionsMode: false }));
    jest.runOnlyPendingTimers();
    expect(nav.mediaOverlaysPause).toHaveBeenCalledTimes(1);
    expect(nav.mediaOverlaysResume).toHaveBeenCalledTimes(1);
});

test("narration restarts at its own rate for highlight changes but stops when switching to speech", async () => {
    const { dispatch, getState } = await openReader();
    dispatch(configure({ mediaOverlaysPlaybackRate: "1.5" }));
    dispatch(playback.setMediaOverlayState.build(nav.MediaOverlaysStateEnum.PLAYING));
    dispatch(configure({ mediaOverlaysUseTTSHighlights: true }));
    expect(nav.mediaOverlaysUseTTSHighlights).toHaveBeenCalledWith(true);
    const off = { red: 0, green: 0, blue: 0 };
    dispatch(configure({ ttsHighlightColor_WORD: off }));
    const { ttsHighlightStyle, ttsHighlightColor } = getState().reader.config;
    expect(nav.ttsHighlightStyle).toHaveBeenCalledWith(ttsHighlightStyle, ttsHighlightColor, HighlightDrawTypeNONE, off);
    dispatch(configure({ mediaOverlaysIgnoreAndUseTTS: true }));
    jest.runOnlyPendingTimers();
    expect(nav.mediaOverlaysStop).toHaveBeenCalledTimes(3);
    expect(jest.mocked(nav.mediaOverlaysPlay).mock.calls).toEqual([[1.5], [1.5]]);
    expect(nav.ttsPlay).not.toHaveBeenCalled();
});

test("toggling publisher typography during a MathJax reload preserves custom spacing and theme", async () => {
    const { dispatch } = await openReader();
    const custom = { fontSize: "135%", wordSpacing: "0.3" };
    dispatch(transient.build(custom));
    dispatch(configure({ ...custom, theme: "night", enableMathJax: true }));
    dispatch(readerActions.allowCustom.build(false));
    expect(nav.readiumCssUpdate).toHaveBeenLastCalledWith({
        setCSS: expect.objectContaining({ fontSize: "100%", wordSpacing: "0", night: true, mathJax: true }),
    });
    dispatch(readerActions.allowCustom.build(true));
    expect(nav.readiumCssUpdate).toHaveBeenLastCalledWith({
        setCSS: expect.objectContaining({ ...custom, night: true, mathJax: true }),
    });
    expect(nav.reloadContent).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1000);
    expect(nav.reloadContent).toHaveBeenCalledTimes(1);
});

test("annotations stay hidden during active audio and a stale selection is rejected after stopping", async () => {
    const { dispatch, getState } = await openReader();
    dispatch(configure({ annotation_defaultDrawView: "hide" }));
    const selection = { ...location, selectionInfo: { cleanText: "Chapter one" } } as MiniLocatorExtended;
    jest.mocked(nav.isCurrentReadingSelection).mockReturnValue(false);
    dispatch(readerActions.setLocator.build(selection));
    dispatch(playback.setTTSState.build(nav.TTSStateEnum.PLAYING));
    dispatch(annotations.trigger.build(true));
    expect(getState().toast.data).toBe("message.notifications.annotationStopPlayback");
    dispatch(toastActions.closeRequest.build(getState().toast.type));
    dispatch(playback.setTTSState.build(nav.TTSStateEnum.STOPPED));
    dispatch(playback.setMediaOverlayState.build(nav.MediaOverlaysStateEnum.PAUSED));
    dispatch(annotations.trigger.build(true));
    expect(getState().toast.data).toBe("message.notifications.annotationStopPlayback");
    expect(getState().reader.config.annotation_defaultDrawView).toBe("hide");
    dispatch(playback.setMediaOverlayState.build(nav.MediaOverlaysStateEnum.STOPPED));
    dispatch(annotations.trigger.build(true));
    expect(getState().toast.data).toBe("reader.annotations.noSelectionToast");
    expect(getState().reader.config.annotation_defaultDrawView).toBe("annotation");
    expect(getState().annotation.draft).toBeUndefined();
    expect(nav.captureReadingSelection).not.toHaveBeenCalled();
});

test("startup waits for the locator before drawing resolvable bookmarks and edits replace the popup", async () => {
    const { dispatch, getState } = await openReader({ note: [bookmark, { ...bookmark, uuid: "pending", locatorExtended: undefined }] });
    dispatch(configure({ annotation_defaultDrawView: "margin" }));
    jest.mocked(nav.highlightsDrawMargin).mockClear();
    dispatch(winCommonActions.initSuccess.build());
    expect(getState().reader.highlight.handler).toEqual([]);
    dispatch(readerActions.setLocator.build(location));
    expect(nav.highlightsDrawMargin).toHaveBeenLastCalledWith(["annotation", "bookmark"]);
    expect(getState().reader.highlight.handler).toMatchObject([["saved", {
        href: "chapter.xhtml", def: { selectionInfo: { cleanText: "Chapter one", rangeInfo: { startContainerElementCssSelector: "#heading" } } },
    }]]);
    dispatch(configure({ annotation_defaultDrawView: "hide" }));
    const edited = { ...bookmark, textualValue: "Review this chapter" };
    dispatch(readerActions.note.addUpdate.build("book", edited, bookmark));
    expect(getState().reader.config.annotation_defaultDrawView).toBe("annotation");
    expect(getState().reader.highlight.handler).toMatchObject([["saved", { def: { textPopup: { text: edited.textualValue } } }]]);
    dispatch(readerActions.note.remove.build(edited));
    await jest.runOnlyPendingTimersAsync();
    expect(getState().reader.highlight.handler).toEqual([]);
});

test("a missing chapter leaves its bookmark pending while a second import round-trips a progression without text", async () => {
    const { dispatch, getState } = await openReader({ lock: true });
    const selector = [{ type: "ProgressionSelector" as const, value: 0.35 }];
    const imported = (source: string): INoteState => ({
        ...bookmark, uuid: source, locatorExtended: undefined,
        readiumAnnotation: { import: { target: { source, selector } } },
    });
    jest.mocked(getResourceCache).mockImplementationOnce(() => { throw new Error("Missing chapter"); });
    dispatch(readerActions.note.addUpdate.build("book", imported("missing.xhtml")));
    dispatch(readerActions.note.addUpdate.build("book", imported("image.xhtml")));
    await jest.runAllTimersAsync();
    const { note, highlight } = getState().reader;
    expect(note).toHaveLength(2);
    expect(note.find(n => n.uuid === "missing.xhtml")).toEqual(imported("missing.xhtml"));
    expect(note.find(n => n.uuid === "image.xhtml")).toMatchObject({
        locatorExtended: { locator: { href: "image.xhtml", locations: { progression: 0.35 } } },
        readiumAnnotation: { export: { selector } },
    });
    expect(highlight.handler).toMatchObject([["image.xhtml", { href: "image.xhtml" }]]);
});
