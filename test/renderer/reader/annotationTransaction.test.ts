import { afterEach, expect, jest, test } from "@jest/globals";
import { ipcRenderer } from "electron";
import { applyMiddleware, combineReducers, legacy_createStore as createStore, type Middleware } from "redux";
import createSagaMiddleware, { type Task } from "redux-saga";
import { captureReadingSelection, clearReadingSelectionIfCurrent } from "@r2-navigator-js/electron/renderer";
import { readerActions } from "readium-desktop/common/redux/actions";
import type { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";
import { EDrawType } from "readium-desktop/common/redux/states/renderer/note";
import { readerLocalActionAnnotations as annotations, readerLocalActionHighlights as highlights } from "readium-desktop/renderer/reader/redux/actions";
import { reduxSyncMiddleware } from "readium-desktop/renderer/reader/redux/middleware/sync";
import { annotationModeEnableReducer } from "readium-desktop/renderer/reader/redux/reducers/annotationModeEnable";
import { saga as noteSaga } from "readium-desktop/renderer/reader/redux/sagas/note";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({ ipcRenderer: { send: jest.fn() } }));
jest.mock("readium-desktop/renderer/reader/createStore", () => ({}));
jest.mock("readium-desktop/renderer/common/analytics", () => ({ logEvent: jest.fn() }));
jest.mock("readium-desktop/common/services/translator", () => ({ getTranslator: jest.fn() }));
jest.mock("@r2-navigator-js/electron/renderer", () => ({
    TTSStateEnum: { STOPPED: "STOPPED" }, MediaOverlaysStateEnum: { STOPPED: "STOPPED" },
    isCurrentReadingSelection: () => true, captureReadingSelection: jest.fn(), clearReadingSelectionIfCurrent: jest.fn(),
}));

const locator = {
    locator: { href: "chapter.xhtml", locations: {} },
    selectionInfo: { cleanText: "Alpha", rangeInfo: { startOffset: 0, endOffset: 5 } },
} as MiniLocatorExtended;
const first = {
    webviewId: 7, href: locator.locator.href, documentInstanceId: "load", selectionGeneration: "A",
    rangeInfo: locator.selectionInfo.rangeInfo,
};
const second = { ...first, selectionGeneration: "B" };
const color = { red: 255, green: 255, blue: 0 };
const tasks: Task[] = [];

afterEach(() => {
    tasks.splice(0).forEach(task => task.cancel());
    jest.useRealTimers();
    jest.resetAllMocks();
});

async function openReader(quick = false) {
    const saga = createSagaMiddleware();
    const inserts: readerActions.note.addUpdate.TAction[] = [];
    const draws: highlights.handler.push.TAction[] = [];
    // Sync sees the original. Saga and the reducer see a fresh object, including
    // on the return trip from main. A WeakMap keyed by the action would miss.
    const cloneActions: Middleware = () => next => action => {
        const copy = { ...(action as { type: string }) };
        if (copy.type === readerActions.note.addUpdate.ID) inserts.push(copy as readerActions.note.addUpdate.TAction);
        if (copy.type === highlights.handler.push.ID) draws.push(copy as highlights.handler.push.TAction);
        return next(copy);
    };
    const state = {
        win: { identifier: "reader" },
        reader: {
            locator, info: { publicationIdentifier: "book" }, noteTotalCount: { state: 0 }, highlight: { handler: [] as const },
            tts: { state: "STOPPED" }, mediaOverlay: { state: "STOPPED" },
            config: { annotation_popoverNotOpenOnNoteTaking: quick, annotation_defaultColor: color, annotation_defaultDrawType: "solid_background" },
        },
    };
    const store = createStore(combineReducers({
        win: () => state.win, reader: () => state.reader, annotation: annotationModeEnableReducer,
    }), applyMiddleware(reduxSyncMiddleware as Middleware, cloneActions, saga));
    tasks.push(...await saga.run(function* () {
        const watchers: Task[] = yield noteSaga();
        return watchers;
    }).toPromise<Task[]>());
    return { dispatch: store.dispatch, inserts, draws };
}

test("cloned actions keep cleanup local to the original draft and correlate overlapping saves by UUID", async () => {
    const { dispatch, inserts, draws } = await openReader();
    jest.mocked(captureReadingSelection).mockReturnValue(first);
    dispatch(annotations.trigger.build(true));
    jest.mocked(captureReadingSelection).mockReturnValue(second);
    dispatch(annotations.trigger.build(true)); // an open editor still owns its original draft
    expect(captureReadingSelection).toHaveBeenCalledTimes(1);
    dispatch(annotations.createNote.build(color, "first", "solid_background", []));
    dispatch(annotations.trigger.build(true));
    dispatch(annotations.createNote.build(color, "second", "solid_background", []));
    expect(inserts).toHaveLength(2);
    const [a, b] = inserts.map(action => action.payload.newNote.uuid);
    expect(a).not.toBe(b);
    const sent = jest.mocked(ipcRenderer.send).mock.calls[0][1].payload.action;
    expect(sent).toEqual(inserts[0]);
    expect(sent).not.toBe(inserts[0]);
    expect(draws).toHaveLength(2);
    expect(JSON.stringify([sent, draws])).not.toMatch(/selectionGeneration|documentInstanceId/);
    dispatch(readerActions.note.insertResult.build("reader", "unrelated", true));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(readerActions.note.insertResult.build("reader", b, true));
    dispatch(readerActions.note.insertResult.build("reader", b, true));
    dispatch(readerActions.note.insertResult.build("reader", a, true));
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[second], [first]]);
});

test("cancel, failed insert and late acknowledgement after timeout cannot clear the selection", async () => {
    jest.useFakeTimers();
    const { dispatch, inserts } = await openReader();
    jest.mocked(captureReadingSelection).mockReturnValue(first);
    dispatch(annotations.trigger.build(true));
    dispatch(annotations.enableMode.build(false, undefined, undefined));
    expect(inserts).toHaveLength(0);
    for (const comment of ["failed", "timed out"]) {
        dispatch(annotations.trigger.build(true));
        dispatch(annotations.createNote.build(color, comment, "solid_background", []));
    }
    expect(inserts).toHaveLength(2);
    const [a, b] = inserts.map(action => action.payload.newNote.uuid);
    dispatch(readerActions.note.insertResult.build("reader", a, false));
    dispatch(readerActions.note.insertResult.build("reader", a, true));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(15_000);
    dispatch(readerActions.note.insertResult.build("reader", b, true));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
});

test("a cloned quick annotation clears once on successful insertion without a highlight mount", async () => {
    const { dispatch, inserts } = await openReader(true);
    jest.mocked(captureReadingSelection).mockReturnValue(first);
    dispatch(annotations.trigger.build(true));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(readerActions.note.insertResult.build("reader", inserts[0].payload.newNote.uuid, true));
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[first]]);
});

test("only a user bookmark at the selected range can request cleanup, even when its note is replayed", async () => {
    const { dispatch, inserts, draws } = await openReader();
    jest.mocked(captureReadingSelection).mockReturnValue(first);
    const bookmark = { group: "bookmark" as const, color, index: 1, created: 1, drawType: EDrawType.bookmark };
    dispatch(annotations.createBookmark.build({ ...bookmark, locatorExtended: locator }));
    dispatch(annotations.createBookmark.build({ ...bookmark, locatorExtended: {
        ...locator, locator: { ...locator.locator, locations: { caretInfo: locator.selectionInfo } },
    } }));
    expect(inserts).toHaveLength(2);
    expect(captureReadingSelection).toHaveBeenCalledTimes(1);
    const [position, selected] = inserts.map(action => action.payload.newNote.uuid);
    dispatch(readerActions.note.insertResult.build("reader", position, true));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(readerActions.note.insertResult.build("reader", selected, true));
    dispatch({ ...inserts[1] });
    dispatch(readerActions.note.insertResult.build("reader", selected, true));
    expect(draws).toHaveLength(3);
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[first]]);
});
