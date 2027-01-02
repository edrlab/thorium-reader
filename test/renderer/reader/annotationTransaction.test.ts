import { afterEach, expect, jest, test } from "@jest/globals";
import { ipcRenderer } from "electron";
import { applyMiddleware, combineReducers, legacy_createStore as createStore, type Middleware } from "redux";
import createSagaMiddleware, { type Task } from "redux-saga";
import { captureReadingSelection, clearReadingSelectionIfCurrent } from "@r2-navigator-js/electron/renderer";
import { readerActions } from "readium-desktop/common/redux/actions";
import { SenderType } from "readium-desktop/common/models/sync";
import type { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";
import { EDrawType, type INoteState } from "readium-desktop/common/redux/states/renderer/note";
import { convertAnnotationStateToReadiumAnnotation } from "readium-desktop/common/readium/annotation/converter";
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

function reply(request: readerActions.note.saveAnnotation.TAction, result: readerActions.note.insertResult.Outcome, reader = "reader") {
    const { note, attemptId } = request.payload;
    return readerActions.note.insertResult.build(reader, result === "inserted" || result === "matched" ?
        { uuid: note.uuid, attemptId, outcome: result, note } : { uuid: note.uuid, attemptId, outcome: result });
}

async function openReader(quick = false) {
    jest.mocked(captureReadingSelection).mockImplementation(() => structuredClone(first));
    const saga = createSagaMiddleware();
    const inserts: readerActions.note.saveAnnotation.TAction[] = [];
    const updates: readerActions.note.addUpdate.TAction[] = [];
    const notes = new Map<string, INoteState>();
    const counts: number[] = [];
    const draws: highlights.handler.push.TAction[] = [];
    // Sync sees the original. Saga and the reducer see a fresh object, including
    // on the return trip from main. A WeakMap keyed by the action would miss.
    const cloneActions: Middleware = () => next => action => {
        const copy = { ...(action as { type: string }) };
        if (copy.type === readerActions.note.saveAnnotation.ID) inserts.push(copy as readerActions.note.saveAnnotation.TAction);
        if (copy.type === readerActions.note.addUpdate.ID) {
            const update = copy as readerActions.note.addUpdate.TAction;
            updates.push(update);
            notes.set(update.payload.newNote.uuid, update.payload.newNote);
        }
        if (copy.type === readerActions.note.remove.ID) notes.delete((copy as readerActions.note.remove.TAction).payload.note.uuid);
        if (copy.type === readerActions.bookmarkTotalCount.ID) counts.push((copy as readerActions.bookmarkTotalCount.TAction).payload.state);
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
        win: () => state.win, reader: () => ({ ...state.reader, note: Array.from(notes.values()) }),
        annotation: annotationReducer,
    }), applyMiddleware(reduxSyncMiddleware as Middleware, cloneActions, saga));
    tasks.push(...await saga.run(function* () {
        const watchers: Task[] = yield noteSaga();
        return watchers;
    }).toPromise<Task[]>());
    return { dispatch: store.dispatch, annotation: () => store.getState().annotation, inserts, updates, notes, draws, counts };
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
    const [a, b] = inserts.map(action => action.payload.note.uuid);
    expect(a).not.toBe(b);
    expect(annotation().pendingSaves).toMatchObject({
        [original.transactionId]: { noteUuid: a, draft: { fields } },
        [next.transactionId]: { noteUuid: b, draft: { fields: { textualValue: "second" } } },
    });
    const sent = jest.mocked(ipcRenderer.send).mock.calls[0][1].payload.action;
    expect(sent).toEqual(inserts[0]);
    expect(sent).not.toBe(inserts[0]);
    expect(draws).toHaveLength(0);
    expect(JSON.stringify([sent, draws])).not.toMatch(/selectionGeneration|documentInstanceId|transactionId/);
    dispatch(readerActions.note.insertResult.build("reader", {
        uuid: "unrelated", outcome: "inserted", attemptId: inserts[1].payload.attemptId, note: inserts[1].payload.note,
    }));
    dispatch(reply(inserts[1], "inserted", "other-reader"));
    expect(annotation().pendingSaves[next.transactionId].noteUuid).toBe(b);
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(reply(inserts[1], "inserted"));
    dispatch(reply(inserts[1], "inserted"));
    expect(Object.keys(annotation().pendingSaves)).toEqual([original.transactionId]);
    dispatch(reply(inserts[0], "inserted"));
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
    expect(inserts[0].payload.note).toMatchObject({ ...fields, drawType: EDrawType.underline });
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(reply(inserts[0], "inserted"));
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
    dispatch(reply(inserts[0], "inserted"));
    expect(annotation().draft).toEqual(newer);
    expect(annotation().pendingSaves).toEqual({});
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(annotations.saveRequested(newer.transactionId, fields));
    dispatch(reply(inserts[1], "inserted"));
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[first]]);
});

test.each([true, false])("canceling a replacement editor preserves Quick deduplication (retry finishes first: %s)", async (retryFirst) => {
    const { dispatch, inserts, annotation } = await openReader();
    dispatch(annotations.trigger.build(true, true));
    dispatch(reply(inserts[0], "failed"));
    const [failed] = Object.values(annotation().failedSaves);
    dispatch(annotations.trigger.build(false));
    const newer = annotation().draft;
    if (!retryFirst) dispatch(annotations.cancelled(newer.transactionId));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();

    dispatch(annotations.retryRequested(failed.draft.transactionId, failed.attemptId));
    dispatch(reply(inserts[1], "inserted"));
    if (retryFirst) {
        expect(annotation().draft).toEqual(newer);
        expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
        dispatch(annotations.cancelled(newer.transactionId));
    }
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual(retryFirst ? [] : [[first]]);
    dispatch(annotations.trigger.build(true, true));
    expect(inserts).toHaveLength(2);
    jest.mocked(captureReadingSelection).mockReturnValue(second);
    dispatch(annotations.trigger.build(true, true));
    expect(inserts).toHaveLength(3);
    dispatch(reply(inserts[2], "inserted"));
    expect(clearReadingSelectionIfCurrent).toHaveBeenLastCalledWith(second);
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
    for (const request of inserts) {
        dispatch(reply(request, "inserted"));
        dispatch(reply(request, "inserted"));
    }
    // The guest has received the clear request but has yet to publish it.
    dispatch(annotations.trigger.build(true, true));
    expect(inserts).toHaveLength(2);
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[first], [second]]);
});

test("a report without a selection generation can be saved once but never authorizes cleanup", async () => {
    const { dispatch, inserts, annotation } = await openReader(true);
    jest.mocked(captureReadingSelection).mockReturnValue(undefined);
    dispatch(annotations.trigger.build(true));
    dispatch(annotations.trigger.build(true));
    expect(inserts).toHaveLength(1);
    dispatch(reply(inserts[0], "unconfirmed"));
    dispatch(annotations.trigger.build(true));
    expect(inserts).toHaveLength(1);
    const [failed] = Object.values(annotation().failedSaves);
    dispatch(annotations.retryRequested(failed.draft.transactionId, failed.attemptId));
    expect(inserts[1].payload.note).toEqual(inserts[0].payload.note);
    dispatch(reply(inserts[1], "matched"));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
});

test("a failed submission is retained across retries without touching the newer editor or its selection", async () => {
    const { dispatch, annotation, inserts, draws } = await openReader();
    dispatch(annotations.trigger.build(true));
    const a = annotation().draft;
    dispatch(annotations.saveRequested(a.transactionId, fields));
    dispatch(annotations.trigger.build(false));
    dispatch(annotations.draftChanged(annotation().draft.transactionId, { textualValue: "still editing B" }));
    const b = annotation().draft;
    const original = inserts[0].payload;
    dispatch(reply(inserts[0], "failed"));
    expect(annotation().failedSaves[a.transactionId]).toEqual({
        draft: { ...a, fields }, noteUuid: original.note.uuid, attemptId: original.attemptId, reason: "failed",
    });
    expect(draws).toHaveLength(0);
    expect(annotation().draft).toEqual(b);
    const retry = annotations.retryRequested(a.transactionId, original.attemptId);
    dispatch(retry);
    dispatch(annotations.retryRequested(a.transactionId, original.attemptId));
    expect(inserts).toHaveLength(2);
    expect(inserts[1].payload).toEqual({ note: original.note, retry: true, attemptId: retry.payload.nextAttemptId });
    expect(inserts[1].payload.attemptId).not.toBe(original.attemptId);
    dispatch(reply(inserts[0], "inserted"));
    dispatch(reply(inserts[0], "failed"));
    expect(annotation().pendingSaves[a.transactionId].attemptId).toBe(retry.payload.nextAttemptId);
    dispatch(reply(inserts[1], "inserted"));
    expect(annotation()).toEqual({ draft: b, pendingSaves: {}, failedSaves: {} });
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
});

test.each([true, false])("timeout with earlier commit = %s reconciles once despite late notifications", async (committed) => {
    jest.useFakeTimers();
    const { dispatch, inserts, annotation, draws, counts } = await openReader(true);
    dispatch(annotations.trigger.build(true));
    const { note, attemptId } = inserts[0].payload;
    const publish = { ...readerActions.note.addUpdate.committed("book", note), sender: { type: SenderType.Main } };
    if (committed) dispatch(publish);
    await jest.advanceTimersByTimeAsync(10_001);
    const [failed] = Object.values(annotation().failedSaves);
    expect(failed.reason).toBe("unconfirmed");
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(annotations.retryRequested(failed.draft.transactionId, attemptId));
    expect(inserts[1].payload.note).toEqual(note);
    expect(inserts[1].payload.attemptId).not.toBe(attemptId);
    dispatch(reply(inserts[0], "inserted"));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(publish);
    dispatch(reply(inserts[1], committed ? "matched" : "inserted"));
    dispatch(publish);
    dispatch(reply(inserts[1], "matched"));
    dispatch(reply(inserts[0], "failed"));
    expect(annotation().failedSaves).toEqual({});
    expect(annotation().pendingSaves).toEqual({});
    expect(counts).toEqual([1]);
    expect(draws).toHaveLength(1);
    expect(JSON.stringify(publish)).not.toMatch(/attemptId|transactionId|selectionGeneration/);
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[first]]);
});

test.each([true, false])("a matched retry recovers export selectors once (initial broadcast received: %s)", async (received) => {
    jest.useFakeTimers();
    const { dispatch, inserts, annotation, notes, counts, draws } = await openReader(true);
    dispatch(annotations.trigger.build(true));
    const { note, attemptId } = inserts[0].payload;
    const current = { ...note, textualValue: "A more recent local edit" };
    if (received) dispatch(readerActions.note.addUpdate.committed("book", current));
    await jest.advanceTimersByTimeAsync(10_001);
    const [transactionId] = Object.keys(annotation().failedSaves);
    dispatch(annotations.retryRequested(transactionId, attemptId));
    const selector = [{ type: "TextPositionSelector", start: 0, end: 5 }];
    const reconciled = { ...note, readiumAnnotation: { export: { selector } } };
    const ack = readerActions.note.insertResult.build("reader", {
        uuid: note.uuid, outcome: "matched", attemptId: inserts[1].payload.attemptId, note: reconciled,
    });
    dispatch(ack);
    const exported = convertAnnotationStateToReadiumAnnotation(notes.get(note.uuid));
    expect(exported.target.selector).toEqual(selector);
    expect(exported.body.value).toBe(received ? current.textualValue : note.textualValue);
    dispatch(readerActions.note.addUpdate.committed("book", reconciled));
    dispatch(ack);
    expect(notes.size).toBe(1);
    expect(counts).toEqual([1]);
    expect(draws).toHaveLength(1);
    expect(clearReadingSelectionIfCurrent).toHaveBeenCalledTimes(1);
    expect(jest.mocked(ipcRenderer.send).mock.calls.some(call => call[1].payload.action.type === readerActions.note.addUpdate.ID)).toBe(false);
});

test.each([true, false])("deleting a committed note prevents a late reply or Retry from restoring it (timed out: %s)", async (timedOut) => {
    jest.useFakeTimers();
    const { dispatch, inserts, annotation, notes, counts, draws } = await openReader(true);
    dispatch(annotations.trigger.build(true));
    const [transactionId] = Object.keys(annotation().pendingSaves);
    const { note, attemptId } = inserts[0].payload;
    dispatch(readerActions.note.addUpdate.committed("book", note));
    if (timedOut) {
        await jest.advanceTimersByTimeAsync(10_001);
        expect(annotation().failedSaves[transactionId].reason).toBe("unconfirmed");
    }
    dispatch(readerActions.note.remove.build(note));
    dispatch(annotations.retryRequested(transactionId, attemptId));
    dispatch(reply(inserts[0], "inserted"));
    expect(inserts).toHaveLength(1);
    expect(annotation().failedSaves).toEqual({});
    expect(notes.size).toBe(0);
    expect(counts).toEqual([1]);
    expect(draws).toHaveLength(1);
    expect(annotation().pendingSaves).toEqual({});
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
});

test("a delayed retry broadcast cannot restore a locally deleted annotation", async () => {
    jest.useFakeTimers();
    const { dispatch, inserts, annotation, notes, counts, draws } = await openReader(true);
    dispatch(annotations.trigger.build(true));
    const { note, attemptId } = inserts[0].payload;
    const publish = { ...readerActions.note.addUpdate.committed("book", note), sender: { type: SenderType.Main } };
    dispatch(publish);
    await jest.advanceTimersByTimeAsync(10_001);
    const [transactionId] = Object.keys(annotation().failedSaves);
    dispatch(annotations.retryRequested(transactionId, attemptId));
    dispatch(readerActions.note.remove.build(note));
    dispatch(publish);
    dispatch(reply(inserts[1], "matched"));
    expect({ notes: notes.size, counts, draws: draws.length }).toEqual({ notes: 0, counts: [1], draws: 1 });
    expect(annotation().pendingSaves).toEqual({});
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
});

test("deleting an edited annotation after a retry conflict ends recovery", async () => {
    jest.useFakeTimers();
    const { dispatch, inserts, annotation } = await openReader(true);
    dispatch(annotations.trigger.build(true));
    const { note, attemptId } = inserts[0].payload;
    dispatch(readerActions.note.addUpdate.committed("book", note));
    await jest.advanceTimersByTimeAsync(10_001);
    const [transactionId] = Object.keys(annotation().failedSaves);
    const edited = { ...note, textualValue: "Edited" };
    dispatch(readerActions.note.addUpdate.build("book", edited, note));
    dispatch(annotations.retryRequested(transactionId, attemptId));
    dispatch(reply(inserts[1], "conflict"));
    const failed = annotation().failedSaves[transactionId];
    expect(failed.reason).toBe("conflict");
    dispatch(readerActions.note.remove.build(edited));
    dispatch(annotations.retryRequested(transactionId, failed.attemptId));
    expect(inserts).toHaveLength(2);
    expect(annotation().failedSaves).toEqual({});
    expect(annotation().pendingSaves).toEqual({});
});

test("a retry that cannot reach main preserves uncertainty and Discard leaves a committed note intact", async () => {
    jest.useFakeTimers();
    const { dispatch, inserts, annotation, updates, counts, draws } = await openReader(true);
    dispatch(annotations.trigger.build(true));
    const { note, attemptId } = inserts[0].payload;
    dispatch({ ...readerActions.note.addUpdate.committed("book", note), sender: { type: SenderType.Main } });
    await jest.advanceTimersByTimeAsync(10_000);
    const [transactionId] = Object.keys(annotation().failedSaves);
    jest.mocked(ipcRenderer.send).mockImplementationOnce(() => { throw new Error("Cannot clone retry"); });
    dispatch(annotations.retryRequested(transactionId, attemptId));
    const failed = annotation().failedSaves[transactionId];
    expect(failed.reason).toBe("unconfirmed");
    dispatch(annotations.discarded(transactionId, failed.attemptId));
    dispatch(reply(inserts[0], "inserted"));
    expect(annotation().failedSaves).toEqual({});
    expect(updates.map(update => update.payload.newNote)).toEqual([note]);
    expect(counts).toEqual([1]);
    expect(draws).toHaveLength(1);
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    expect(jest.mocked(ipcRenderer.send).mock.calls.some(call => call[1].payload.action.type === readerActions.note.remove.ID)).toBe(false);
});

test("a dispatch failure preserves the draft and stale Discard cannot remove a later conflict", async () => {
    const { dispatch, inserts, annotation, draws } = await openReader();
    dispatch(annotations.trigger.build(true));
    const { transactionId } = annotation().draft;
    jest.mocked(ipcRenderer.send).mockImplementationOnce(() => { throw new Error("Cannot clone request"); });
    dispatch(annotations.saveRequested(transactionId, fields));
    const failed = annotation().failedSaves[transactionId];
    expect(failed).toMatchObject({ reason: "failed", draft: { fields, locatorExtended: locator } });
    dispatch(annotations.retryRequested(transactionId, failed.attemptId));
    dispatch(reply(inserts[0], "conflict"));
    dispatch(annotations.discarded(transactionId, failed.attemptId));
    dispatch(annotations.retryRequested(transactionId, failed.attemptId));
    expect(annotation().failedSaves[transactionId].reason).toBe("conflict");
    expect(inserts).toHaveLength(1);
    dispatch(annotations.discarded(transactionId, inserts[0].payload.attemptId));
    dispatch(reply(inserts[0], "inserted"));
    expect(annotation().failedSaves).toEqual({});
    expect(draws).toHaveLength(0);
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    expect(jest.mocked(ipcRenderer.send).mock.calls.map(call => call[1].payload.action.type))
        .toEqual([readerActions.note.saveAnnotation.ID, readerActions.note.saveAnnotation.ID]);
});

test("only a user bookmark at the selected range can request cleanup, even when its note is replayed", async () => {
    const { dispatch, updates: inserts, draws } = await openReader();
    const bookmark = { group: "bookmark" as const, color, index: 1, created: 1, drawType: EDrawType.bookmark };
    dispatch(annotations.createBookmark.build({ ...bookmark, locatorExtended: locator }));
    dispatch(annotations.createBookmark.build({ ...bookmark, locatorExtended: {
        ...locator, locator: { ...locator.locator, locations: { caretInfo: locator.selectionInfo } },
    } }));
    expect(inserts).toHaveLength(2);
    expect(captureReadingSelection).toHaveBeenCalledTimes(1);
    const [position, selected] = inserts.map(action => action.payload.newNote.uuid);
    dispatch(readerActions.note.insertResult.build("reader", { uuid: position, outcome: "inserted" }));
    expect(clearReadingSelectionIfCurrent).not.toHaveBeenCalled();
    dispatch(readerActions.note.insertResult.build("reader", { uuid: selected, outcome: "inserted" }));
    dispatch({ ...inserts[1] });
    dispatch(readerActions.note.insertResult.build("reader", { uuid: selected, outcome: "inserted" }));
    expect(draws).toHaveLength(3);
    expect(jest.mocked(clearReadingSelectionIfCurrent).mock.calls).toEqual([[first]]);
});
