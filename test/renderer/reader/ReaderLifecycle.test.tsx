/* eslint-disable @typescript-eslint/no-require-imports -- DOM-dependent modules must load after JSDOM globals. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { ipcRenderer } from "electron";
import { JSDOM } from "jsdom";
import * as React from "react";
import type { Root } from "react-dom/client";
import { Provider } from "react-redux";
import { legacy_createStore as createStore, type Store } from "redux";
import { DialogTypeName } from "readium-desktop/common/models/dialog";
import type { ReaderInfo } from "readium-desktop/common/models/reader";
import { ToastType } from "readium-desktop/common/models/toast";
import { dialogActions, keyboardActions, readerActions, toastActions } from "readium-desktop/common/redux/actions";
import { rootReducer } from "readium-desktop/renderer/reader/redux/reducers";

jest.mock("electron", () => ({
    ipcRenderer: Object.assign(new (require("node:events").EventEmitter)(), { send: jest.fn() }),
}));
jest.mock("divina-player-js", () => ({}));
jest.mock("@r2-navigator-js/electron/renderer/dom", () => ({}));
jest.mock("@r2-navigator-js/electron/renderer/audiobook", () => ({}));
jest.mock("@r2-navigator-js/electron/renderer/index", () => ({
    TTSStateEnum: { STOPPED: "STOPPED" }, MediaOverlaysStateEnum: { STOPPED: "STOPPED" },
    mediaOverlaysEnableCaptionsMode: jest.fn(), mediaOverlaysEnableSkippability: jest.fn(),
    highlightsClickListen: jest.fn(), keyboardFocusRequest: jest.fn(),
}));
jest.mock("readium-desktop/renderer/assets/styles/components/readerFooter.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/reader-app.scss", () => ({}));
jest.mock("readium-desktop/renderer/reader/createStore", () => ({ getStore: () => mockStore }));
jest.mock("readium-desktop/renderer/common/analytics", () => ({ logEvent: jest.fn() }));
jest.mock("readium-desktop/common/services/translator", () => ({ getTranslator: () => ({ __: (key: string) => key }) }));
jest.mock("readium-desktop/renderer/common/components/hoc/translator", () => ({
    withTranslator: (Component: React.ComponentType<{ __: (key: string) => string }>) => (props: object) =>
        React.createElement(Component, { ...props, __: (key: string) => key }),
}));
jest.mock("readium-desktop/renderer/common/components/SkipLink", () => (): null => null);
jest.mock("readium-desktop/renderer/common/components/Tooltippy", () => ({}));
jest.mock("readium-desktop/renderer/reader/components/ReaderHeader", () => (): null => null);
jest.mock("readium-desktop/renderer/reader/components/ReaderFooter", () => (): null => null);
jest.mock("readium-desktop/renderer/reader/components/AnnotationRecovery", () => ({}));
jest.mock("readium-desktop/renderer/reader/components/OpdsProgressionDialog", () => ({ OpdsProgressionDialog: (): null => null }));

const reducer = rootReducer();
const initial = reducer(undefined, { type: "@@INIT" });
const info = {
    publicationIdentifier: "book", manifestUrlHttp: "thoriumhttps://0.0.0.0/pub/Ym9vaw%3D%3D/manifest.json",
    publicationView: { identifier: "book", isPDF: true }, navigator: { r2PublicationHasMediaOverlays: false },
    r2Publication: { Spine: [{ Href: "book.pdf", TypeLink: "application/pdf" }] },
} as ReaderInfo;
let mockStore: Store<ReturnType<typeof reducer>>;
let dom: JSDOM;
let root: Root;
let view: Element & { send: ReturnType<typeof jest.fn> };
const source = "highlight:create-from-selection";
const draft = { type: "pdf-text-highlight", page: 4, quote: "Chapter four", rects: [{ x1: 1, y1: 2, x2: 3, y2: 4 }] };

function receive(key: string, ...args: unknown[]) {
    React.act(() => {
        view.dispatchEvent(Object.assign(new window.Event("ipc-message"), {
            channel: "pdf-eventbus", args: [{ key: JSON.stringify(key), payload: JSON.stringify(args) }],
        }));
    });
}

function press(...codes: string[]) {
    const key = (code: string) => ({ code, elementName: "BODY", elementAttributes: {} });
    for (const code of codes) receive("keydown", key(code));
    for (const code of codes.reverse()) receive("keyup", key(code));
}

beforeEach(() => {
    jest.useFakeTimers();
    dom = new JSDOM('<div id="host"></div>', { url: "filex://0.0.0.0/dist/index_reader.html", pretendToBeVisual: true });
    const { window } = dom;
    Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    mockStore = createStore(reducer, { ...initial, reader: { ...initial.reader, info } });
    const Reader = (require("readium-desktop/renderer/reader/components/Reader") as
        typeof import("readium-desktop/renderer/reader/components/Reader")).default;
    root = (require("react-dom/client") as typeof import("react-dom/client")).createRoot(document.getElementById("host"));
    React.act(() => root.render(<Provider store={mockStore}><Reader /></Provider>));
    view = Object.assign(document.querySelector("webview"), { send: jest.fn() });
});

afterEach(() => {
    React.act(() => root?.unmount());
    dom.window.close();
    jest.useRealTimers();
    ipcRenderer.removeAllListeners();
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"]) Reflect.deleteProperty(globalThis, key);
    jest.restoreAllMocks();
    jest.clearAllMocks();
});

test("reader releases its accessibility and PDF annotation listeners when the guest is detached", () => {
    expect(ipcRenderer.send).toHaveBeenCalledWith("accessibility-support-query");
    React.act(() => { ipcRenderer.emit("accessibility-support-changed", {}, true); });
    expect(mockStore.getState().reader.config.paged).toBe(false);
    receive("annotation:selection-error", { source, reason: "empty" });
    expect(mockStore.getState().toast).toMatchObject({
        open: true, type: ToastType.Info, data: "reader.annotations.error.pdf.validationSelection",
    });
    receive("annotations:ready");
    expect(view.send).toHaveBeenCalledWith("pdf-eventbus", { key: '"annotations:sync"', payload: '[{"annotations":[]}]' });
    React.act(() => {
        ipcRenderer.emit("accessibility-support-changed", {}, false);
        mockStore.dispatch(readerActions.setConfig.build({ paged: true, annotation_popoverNotOpenOnNoteTaking: true }));
        mockStore.dispatch(toastActions.closeRequest.build(ToastType.Info));
    });
    React.act(() => root.render(null));
    ipcRenderer.emit("accessibility-support-changed", {}, true);
    receive("annotation:selection-error", { source, reason: "empty" });
    receive("annotation:create-requested", { source, draft });
    expect(mockStore.getState().reader.note).toEqual([]);
    expect(mockStore.getState().toast.open).toBe(false);
    expect(mockStore.getState().reader.config.paged).toBe(true);
});

test("quick annotations are disabled in a modal and an invalid PDF selection cannot save a note", () => {
    const quick = ["AltLeft", "ShiftLeft", "KeyQ"];
    React.act(() => { mockStore.dispatch(dialogActions.openRequest.build(DialogTypeName.ReaderMenu, { id: "", edit: false })); });
    press(...quick);
    expect(view.send).not.toHaveBeenCalled();
    React.act(() => { mockStore.dispatch(dialogActions.closeRequest.build()); });
    press(...quick);
    expect(view.send).toHaveBeenCalledWith("pdf-eventbus", { key: JSON.stringify(source), payload: "[]" });
    receive("annotation:create-requested", { source, draft: { ...draft, rects: [] } });
    expect(mockStore.getState().toast).toMatchObject({ open: true, type: ToastType.Error });
    expect(mockStore.getState().reader.note).toEqual([]);
    press(...quick);
    receive("annotation:create-requested", { source, draft });
    expect(mockStore.getState().reader.note).toMatchObject([{ group: "annotation", pdfAnnotation: draft }]);
});

test("reassigning next page removes the previous shortcut and accessibility mode reserves page keys", () => {
    const shortcuts = mockStore.getState().keyboard.shortcuts;
    React.act(() => {
        mockStore.dispatch(keyboardActions.setShortcuts.build({
            ...shortcuts, NavigateNextPage: { ...shortcuts.NavigateNextPage, key: "KeyJ" },
        }, false));
    });
    press("ArrowRight");
    expect(view.send).not.toHaveBeenCalled();
    press("KeyJ");
    press("ArrowLeft");
    expect(view.send.mock.calls).toEqual([
        ["pdf-eventbus", { key: '"page-next"', payload: "[]" }],
        ["pdf-eventbus", { key: '"page-previous"', payload: "[]" }],
    ]);
    view.send.mockClear();
    React.act(() => { ipcRenderer.emit("accessibility-support-changed", {}, true); });
    press("KeyJ");
    press("ArrowLeft");
    expect(view.send).not.toHaveBeenCalled();
});

test("only the latest explicit chapter navigation is announced in accessibility mode", () => {
    React.act(() => { ipcRenderer.emit("accessibility-support-changed", {}, true); });
    const modifiers = ["ControlLeft", "ShiftLeft"];
    if (mockStore.getState().keyboard.shortcuts.NavigateNextChapter.alt) modifiers.push("AltLeft");
    press(...modifiers, "ArrowRight");
    press(...modifiers, "ArrowLeft");
    const alert = document.querySelector('[role="alert"]');
    expect(alert.textContent).toBe("");
    React.act(() => { jest.advanceTimersByTime(400); });
    expect(alert.textContent).toBe("reader.navigation.screenPrevious");
});

test("unsupported PDF zoom and spread values fall back without losing the updated page or scroll position", () => {
    receive("savePreferences", { page: 2, scrollTop: 16, zoom: 150, spreadMode: 2 });
    expect(mockStore.getState().reader.pdfConfig).toEqual({ scale: 150, spreadmode: 2 });
    receive("savePreferences", { page: 3, scrollTop: 328, zoom: "unknown", spreadMode: 4 });
    expect(mockStore.getState().reader.pdfConfig).toEqual({ scale: "page-fit", spreadmode: 0 });
    expect(mockStore.getState().reader.locator.locator).toMatchObject({ href: "3", locations: { position: 328 } });
});
