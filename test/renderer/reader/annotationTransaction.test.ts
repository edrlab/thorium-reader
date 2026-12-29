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
import { annotationReducer } from "readium-desktop/renderer/reader/redux/reducers/annotation";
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
const fields = { color, textualValue: "first", drawType: "underline" as const, tags: ["review"] };
const tasks: Task[] = [];

afterEach(() => {
    tasks.splice(0).forEach(task => task.cancel());
    jest.useRealTimers();
    jest.resetAllMocks();
});

async function openReader(quick = false) {
    jest.mocked(captureReadingSelection).mockImplementation(() => structuredClone(first));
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
        win: () => state.win, reader: () => state.reader, annotation: annotationReducer,
    }), applyMiddleware(reduxSyncMiddleware as Middleware, cloneActions, saga));
    tasks.push(...await saga.run(function* () {
        const watchers: Task[] = yield noteSaga();
        return watchers;
    }).toPromise<Task[]>());
    return { dispatch: store.dispatch, annotation: () => store.getState().annotation, inserts, draws };
}

test("cloned actions keep cleanup local to the original draft and correlate overlapping saves by UUID", async () => {
    const { dispatch, inserts, draws, annotation } = await openReader();
    dispatch(annotations.trigger.build(true));
    const original = annotation().draft;
    expect(original).toMatchObject({ locatorExtended: locator, quote: "Alpha", fromKeyboard: true });
    expect(original.locatorExtended).not.toBe(locator);
    jest.mocked(captureReadingSelection).mockReturnValue(second);
    dispatch(annotations.trigger.build(true)); // an open editor still owns its original draft
    expect(captureReadingSelection).toHaveBeenCalledTimes(1);
    expect(annotation().draft).toEqual(original);
    dispatch(annotations.saveRequested(original.transactionId, fields));
    expect(annotation().draft).toBeUndefined();
    dispatch(annotations.trigger.build(true));
    const next = annotation().draft;
    dispatch(annotations.saveRequested(next.transactionId, { ...fields, textualValue: "second" }));
    expect(inserts).toHaveLength(2);
    const [a, b] = inserts.map(action => action.payload.newNote.uuid);
    expect(a).not.toBe(b);
    expect(annotation().pendingSaves).toMatchObject({
        [original.transactionId]: { noteUuid: a, draft: { fields } },
        [next.transactionId]: { noteUuid: b, draft: { fields: { textualValue: "second" } } },
    });
    const sent = jest.mocked(ipcRenderer.send).mock.calls[0][1].payload.action;
    expect(sent).toEqual(inserts[0]);
    expect(sent).not.toBe(inserts[0]);
    expect(draws).toHaveLength(2);
    expect(JSON.stringify([sent, draws])).not.toMatch(/selectionGeneration|documentInstanceId|transactionId/);
    dispatch(readerActions.note.insertResult.build("reader", "unrelated", true));
    dispatch(readerActions.note.insertResult.build("other-reader", b, true));
    expect(annotation().pendingSaves[next.transactionId].noteUuid).toBe(b);
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(readerActions.note.insertResult.build("reader", b, true));
    dispatch(readerActions.note.insertResult.build("reader", b, true));
    expect(Object.keys(annotation().pendingSaves)).toEqual([original.transactionId]);
    dispatch(readerActions.note.insertResult.build("reader", a, true));
    expect(annotation().pendingSaves).toEqual({});
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[second], [first]]);
});

test("stale edits, Cancel and Save cannot affect a replacement draft and double Save inserts only once", async () => {
    const { dispatch, inserts, annotation } = await openReader();
    dispatch(annotations.trigger.build(false));
    const stale = annotation().draft.transactionId;
    dispatch(annotations.cancelled(stale));
    expect(annotation().draft).toBeUndefined();
    dispatch(annotations.trigger.build(true));
    const current = annotation().draft.transactionId;
    expect(current).not.toBe(stale);
    dispatch(annotations.draftChanged(current, { textualValue: "editing" }));
    dispatch(annotations.draftChanged(current, { tags: ["keep"] }));
    dispatch(annotations.draftChanged(stale, { textualValue: "lost", tags: [] }));
    dispatch(annotations.cancelled(stale));
    dispatch(annotations.saveRequested(stale, fields));
    expect(annotation().draft).toMatchObject({ transactionId: current, fields: { textualValue: "editing", tags: ["keep"] } });
    expect(inserts).toHaveLength(0);
    dispatch(annotations.saveRequested(current, fields));
    dispatch(annotations.saveRequested(current, { ...fields, textualValue: "duplicate" }));
    expect(inserts).toHaveLength(1);
    expect(inserts[0].payload.newNote).toMatchObject({ ...fields, drawType: EDrawType.underline });
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(readerActions.note.insertResult.build("reader", inserts[0].payload.newNote.uuid, true));
    expect(annotation().pendingSaves).toEqual({});
    expect(clearReadingSelectionIfCurrent).toHaveBeenCalledTimes(1);
});

test("a new draft on the same live selection owns it when the previous save finishes", async () => {
    const { dispatch, inserts, annotation } = await openReader();
    dispatch(annotations.trigger.build(true));
    dispatch(annotations.saveRequested(annotation().draft.transactionId, fields));
    dispatch(annotations.trigger.build(false));
    const newer = annotation().draft;
    expect(newer).toMatchObject({ fromKeyboard: false, quote: "Alpha" });
    dispatch(readerActions.note.insertResult.build("reader", inserts[0].payload.newNote.uuid, true));
    expect(annotation().draft).toEqual(newer);
    expect(annotation().pendingSaves).toEqual({});
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(annotations.saveRequested(newer.transactionId, fields));
    dispatch(readerActions.note.insertResult.build("reader", inserts[1].payload.newNote.uuid, true));
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[first]]);
});

test("quick save deduplicates cloned snapshots while allowing a new generation at identical offsets", async () => {
    jest.useFakeTimers();
    const { dispatch, inserts, annotation } = await openReader();
    dispatch(annotations.trigger.build(true, true));
    await jest.advanceTimersByTimeAsync(500);
    dispatch(annotations.trigger.build(true, true));
    expect(inserts).toHaveLength(1);
    jest.mocked(captureReadingSelection).mockReturnValue(second);
    dispatch(annotations.trigger.build(true, true));
    expect(inserts).toHaveLength(2);
    expect(annotation().draft).toBeUndefined();
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    for (const { payload: { newNote } } of inserts) {
        dispatch(readerActions.note.insertResult.build("reader", newNote.uuid, true));
        dispatch(readerActions.note.insertResult.build("reader", newNote.uuid, true));
    }
    // The guest has received the clear request but has yet to publish it.
    dispatch(annotations.trigger.build(true, true));
    expect(inserts).toHaveLength(2);
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[first], [second]]);
});

test("a report without a selection generation can be saved once but never authorizes cleanup", async () => {
    const { dispatch, inserts } = await openReader(true);
    jest.mocked(captureReadingSelection).mockReturnValue(undefined);
    dispatch(annotations.trigger.build(true));
    dispatch(annotations.trigger.build(true));
    expect(inserts).toHaveLength(1);
    dispatch(readerActions.note.insertResult.build("reader", inserts[0].payload.newNote.uuid, true));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
});

test("failed and timed-out quick saves release the selection for retry and ignore late success", async () => {
    jest.useFakeTimers();
    const { dispatch, inserts, annotation } = await openReader(true);
    dispatch(annotations.trigger.build(true));
    const failed = inserts[0].payload.newNote.uuid;
    dispatch(readerActions.note.insertResult.build("reader", failed, false));
    expect(annotation().pendingSaves).toEqual({});
    dispatch(annotations.trigger.build(true));
    const expired = inserts[1].payload.newNote.uuid;
    await jest.advanceTimersByTimeAsync(15_000);
    expect(annotation().pendingSaves).toEqual({});
    dispatch(annotations.trigger.build(true));
    expect(inserts).toHaveLength(3);
    dispatch(readerActions.note.insertResult.build("reader", failed, true));
    dispatch(readerActions.note.insertResult.build("reader", expired, true));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(readerActions.note.insertResult.build("reader", inserts[2].payload.newNote.uuid, true));
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[first]]);
});

test("only a user bookmark at the selected range can request cleanup, even when its note is replayed", async () => {
    const { dispatch, inserts, draws } = await openReader();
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
