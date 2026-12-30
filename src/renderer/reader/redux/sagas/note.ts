// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END=

// note.ts
// bookmarks or annotations

import debug_ from "debug";
import { takeSpawnEvery } from "readium-desktop/common/redux/sagas/takeSpawnEvery";
import { SagaGenerator } from "typed-redux-saga";
import { actionChannel as actionChannelTyped, select as selectTyped, take as takeTyped, race as raceTyped, put as putTyped, all as allTyped, call as callTyped, spawn as spawnTyped, delay as delayTyped } from "typed-redux-saga/macro";
import { readerAnalyticsEvents } from "readium-desktop/common/analytics/reader";
import { readerLocalActionAnnotations as annotations, readerLocalActionHighlights, readerLocalActionLocatorHrefChanged } from "../actions";
import { spawnLeading } from "readium-desktop/common/redux/sagas/spawnLeading";
import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { winCommonActions } from "readium-desktop/common/redux/actions";
import { readerActions, toastActions } from "readium-desktop/common/redux/actions";
import { ToastType } from "readium-desktop/common/models/toast";

import { captureReadingSelection, clearReadingSelectionIfCurrent, highlightsDrawMargin, IReadingSelectionSnapshot, isCurrentReadingSelection, MediaOverlaysStateEnum, TTSStateEnum } from "@r2-navigator-js/electron/renderer";
import { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";

import type { IAnnotationDraft } from "readium-desktop/common/redux/states/renderer/annotation";
import { uuidv4 } from "readium-desktop/utils/uuid";
import { sameRanges } from "@r2-navigator-js/electron/common/selection";
import { IHighlightHandlerState } from "readium-desktop/common/redux/states/renderer/highlight";
import { getTranslator } from "readium-desktop/common/services/translator";
import { EDrawType, INoteState } from "readium-desktop/common/redux/states/renderer/note";
import { checkIfIsAllSelectorsNoteAreGeneratedForReadiumAnnotation, readiumAnnotationSelectorFromNote } from "./readiumAnnotation/selector";
import { clone, equals } from "ramda";
import { convertSelectorTargetToLocatorExtended } from "readium-desktop/common/readium/annotation/converter";
import { getResourceCache } from "readium-desktop/common/redux/sagas/resourceCache";
import { logEvent } from "readium-desktop/renderer/common/analytics";

// Logger
const debug = debug_("readium-desktop:renderer:reader:redux:sagas:annotation");
debug("_");

// click from highlight
// function* annotationClick(action: readerLocalActionHighlights.click.TAction) {
//     const { uuid, def: {group} } = action.payload;
//     if (uuid && group === "annotation") {
//         debug(`highlightClick ACTION (will focus) -- handlerState: [${JSON.stringify(action.payload, null, 4)}]`);

//         // const { payload: { uuid } } = action;

//         // const { currentFocusUuid } = yield* selectTyped((store: IReaderRootState) => store.annotationControlMode.focus);
//         // yield* putTyped(readerLocalActionAnnotations.focusMode.build({previousFocusUuid: currentFocusUuid || "", currentFocusUuid: uuid, editionEnable: true}));
//     }
// }

// // focus from annotation menu
// function* annotationFocus(action: readerLocalActionAnnotations.focus.TAction) {
//     debug(`annotationFocus -- action: [${JSON.stringify(action.payload, null, 4)}]`);

//     // const { payload: { uuid } } = action;

//     // const { currentFocusUuid } = yield* selectTyped((store: IReaderRootState) => store.annotationControlMode.focus);
//     // yield* putTyped(readerLocalActionAnnotations.focusMode.build({previousFocusUuid: currentFocusUuid || "", currentFocusUuid: uuid, editionEnable: false}));
// }

export function* noteUpdateExportSelectorFromLocatorExtended(note: INoteState) {
    try {
        if ((yield* selectTyped((state: IReaderRootState) => state.reader.lock)) &&
        note.locatorExtended && !checkIfIsAllSelectorsNoteAreGeneratedForReadiumAnnotation(note)) {

            const { publicationView, publicationIdentifier } = yield* selectTyped((state: IReaderRootState) => state.reader.info);
            const isLcp = !!publicationView.lcp;

            const sourceHref = note.locatorExtended.locator?.href;
            const cacheDoc = yield* callTyped(getResourceCache, sourceHref);
            const xmlDom = cacheDoc?.xmlDom;

            const selector = yield* callTyped(readiumAnnotationSelectorFromNote, note, isLcp, sourceHref, xmlDom);

            debug(`${note.uuid} does not have any readiumAnnotationSelector so let's update the note with this new selectors: ${JSON.stringify(selector, null, 2)}`);
            yield* putTyped(readerActions.note.addUpdate.build(
                publicationIdentifier,
                { ...note, readiumAnnotation: { ...note?.readiumAnnotation || {}, export: { selector } } },
                note,
            ));
        }
    } catch (e) {
        debug(`ERROR: ${note.uuid} selectors compute CRASH`, e);
    }
}

export function* noteUpdateLocatorExtendedFromImportSelector(note: INoteState) {

    try {
        const importTarget = note.readiumAnnotation?.import?.target;
        if ((yield* selectTyped((state: IReaderRootState) => state.reader.lock)) &&
            !note.locatorExtended && importTarget?.source &&
            (importTarget.selector.length || note.group === "bookmark")) {

            const target = importTarget;

            debug("SelectorTarget from noteParserState", JSON.stringify(target, null, 2));

            const cacheDoc = yield* callTyped(getResourceCache, target.source);
            const xmlDom = cacheDoc?.xmlDom;

            const isABookmark = note.group === "bookmark"; // TODO: need a better way do distinguish bookmark selector from annotation selector with one character ? See https://github.com/edrlab/thorium-reader/issues/2988
            const locatorExtended = yield* callTyped(convertSelectorTargetToLocatorExtended, target, undefined, isABookmark, xmlDom, target.source);

            if (equals(locatorExtended, note.locatorExtended)) {
                debug(`ERROR: ${note.uuid} locatorExtended not updated, same as previous one`);
                return ;
            }

            debug(`${note.uuid} doesn't have any locator so let's update the note with the new locator generated: ${JSON.stringify(locatorExtended, null, 2)}`);
            const { publicationIdentifier } = yield* selectTyped((state: IReaderRootState) => state.reader.info);
            yield* putTyped(readerActions.note.addUpdate.build(publicationIdentifier, { ...note, locatorExtended }, note));
        }

    } catch (e) {
        debug(`ERROR: ${note.uuid} import selectors compute CRASH`, e);
    }
}

function* noteAddUpdate(action: readerActions.note.addUpdate.TAction) {

    const { previousNote: previousNote, newNote: note } = action.payload;
    // A replay of a committed note can supply missing export selectors only.
    if (action.payload.committed && previousNote) return;

    const currentBookmarkTotalCount = yield* selectTyped((state: IReaderRootState) => state.reader.noteTotalCount.state);
    if (!previousNote && note) {
        yield* putTyped(readerActions.bookmarkTotalCount.build(currentBookmarkTotalCount + 1));
    }

    yield* spawnTyped(function* () {

        yield* delayTyped(10);
        // backgroud compute LocatorExtended TO readiumAnnotationSelector
        yield* callTyped(noteUpdateExportSelectorFromLocatorExtended, note);
        // backgroud compute readiumAnnotationSelector TO LocatorExtended
        yield* callTyped(noteUpdateLocatorExtendedFromImportSelector, note);
    });

    if (!note.locatorExtended) {
        return ;
    }

    const item = yield* selectTyped((store: IReaderRootState) => store.reader.highlight.handler.find(([_, highlightState]) => highlightState.uuid === note.uuid));
    let update = false;
    if (!previousNote) {
        debug(`[${note.uuid}] update because previousNote was undefined`);
        update = true;
    }
    if (!update && previousNote && !item) {
        update = true;
        debug(`[${note.uuid}] update because previousNote is defined but with no current highlight found`);
        yield* putTyped(readerLocalActionHighlights.handler.pop.build([{ uuid: note.uuid }]));
    }
    if (!update && previousNote?.color.red !== note.color.red || previousNote?.color.blue !== note.color.blue || previousNote?.color.green !== note.color.green) {
        debug(`[${note.uuid}] update because color note has changed`);
        update = true;
    }
    if (!update && item && item[1]?.def && note.textualValue && item[1].def.textPopup?.text !== note.textualValue) {
        debug(`[${note.uuid}] update because textPopup has changed`);
        update = true;
    }
    if (!update && previousNote.drawType !== note.drawType) {
        debug(`[${note.uuid}] update because drawType has changed`);
        update = true;
    }
    if (!update) {
        return ;
    }

    // if (!textPopup?.text || !note.textualValue && textPopup?.text || note.textualValue !== textPopup?.text || color.blue !== note.color.blue || color.red !== note.color.red || color.green !== note.color.green || drawType !== note.drawType) {
    yield* putTyped(readerLocalActionHighlights.handler.pop.build([{ uuid: note.uuid }]));
    yield* putTyped(readerLocalActionHighlights.handler.push.build([
        {
            uuid: note.uuid,
            href: note.locatorExtended.locator.href,
            def: {
                textPopup: note.textualValue ? {
                    text: note.textualValue, // multiline
                    dir: "ltr", // TODO
                    lang: "en", // TODO
                } : undefined,
                selectionInfo: note.group === "bookmark" ? {
                    textFragment: undefined,
                    rangeInfo: note.locatorExtended.locator.locations.caretInfo?.rangeInfo || {
                        startContainerElementCssSelector: note.locatorExtended.locator.locations.cssSelector,
                        // startContainerElementCFI: undefined,
                        startContainerElementXPath: undefined,
                        startContainerChildTextNodeIndex: -1,
                        startOffset: -1,
                        endContainerElementCssSelector: note.locatorExtended.locator.locations.cssSelector,
                        // endContainerElementCFI: undefined,
                        endContainerElementXPath: undefined,
                        endContainerChildTextNodeIndex: -1,
                        endOffset: -1,
                        cfi: undefined,
                    },
                    cleanBefore: note.locatorExtended.locator.locations.caretInfo?.cleanBefore || note.locatorExtended.locator.text?.before || "",
                    cleanText: note.locatorExtended.locator.locations.caretInfo?.cleanText || note.locatorExtended.locator.text?.highlight || note.locatorExtended.locator.title || "",
                    cleanAfter: note.locatorExtended.locator.locations.caretInfo?.cleanAfter || note.locatorExtended.locator.text?.after || "",
                    rawBefore: note.locatorExtended.locator.locations.caretInfo?.rawBefore || note.locatorExtended.locator.text?.beforeRaw || "",
                    rawText: note.locatorExtended.locator.locations.caretInfo?.rawText || note.locatorExtended.locator.text?.highlightRaw || note.locatorExtended.locator.title || "",
                    rawAfter: note.locatorExtended.locator.locations.caretInfo?.rawAfter || note.locatorExtended.locator.text?.afterRaw || "",
                } : {
                    textFragment: undefined,
                    rangeInfo: note.locatorExtended.selectionInfo?.rangeInfo || {
                        startContainerElementCssSelector: note.locatorExtended.locator.locations.cssSelector,
                        // startContainerElementCFI: undefined,
                        startContainerElementXPath: undefined,
                        startContainerChildTextNodeIndex: -1,
                        startOffset: -1,
                        endContainerElementCssSelector: note.locatorExtended.locator.locations.cssSelector,
                        // endContainerElementCFI: undefined,
                        endContainerElementXPath: undefined,
                        endContainerChildTextNodeIndex: -1,
                        endOffset: -1,
                        cfi: undefined,
                    },
                    cleanBefore: note.locatorExtended.selectionInfo?.cleanBefore || note.locatorExtended.locator.text?.before || "",
                    cleanText: note.locatorExtended.selectionInfo?.cleanText || note.locatorExtended.locator.text?.highlight || "",
                    cleanAfter: note.locatorExtended.selectionInfo?.cleanAfter || note.locatorExtended.locator.text?.after || "",
                    rawBefore: note.locatorExtended.selectionInfo?.rawBefore || note.locatorExtended.locator.text?.beforeRaw || "",
                    rawText: note.locatorExtended.selectionInfo?.rawText || note.locatorExtended.locator.text?.highlightRaw || "",
                    rawAfter: note.locatorExtended.selectionInfo?.rawAfter || note.locatorExtended.locator.text?.afterRaw || "",
                },
                color: { ...note.color },
                group: note.group,
                drawType: Number(note.drawType),
            },
        },
    ]));

    if (note.group === "bookmark") {
        const defaultDrawView = yield* selectTyped((state: IReaderRootState) => state.reader.config.annotation_defaultDrawView);
        if (defaultDrawView === "hide"
            // SKIP ENTIRELY, see ABOVE
            // ttsState === TTSStateEnum.STOPPED &&
            // mediaOverlaysState === MediaOverlaysStateEnum.STOPPED
        ) { // NOT "margin" or "annotation"
            yield* putTyped(readerActions.setConfig.build({ annotation_defaultDrawView: "annotation" }));

            const currentLocation = yield* selectTyped((state: IReaderRootState) => state.reader.locator);
            const href1 = currentLocation?.locator?.href;
            const href2 = currentLocation?.secondWebViewHref;
            yield* putTyped(readerLocalActionLocatorHrefChanged.build(href1, href1, href2, href2));
        }
    }
}

function* noteRemove(action: readerActions.note.remove.TAction) {

    const { note } = action.payload;
    debug(`noteRemove : [${note}]`);

    yield* putTyped(readerLocalActionHighlights.handler.pop.build([{ uuid: note.uuid }]));
}

// Only this reader's workers share the transient selection snapshots. A second
// editor may take ownership of the same range while the first write is pending.
interface SelectionClaim {
    selection: IReadingSelectionSnapshot;
    ownsCleanup: boolean;
}

interface SelectionClaims {
    pending: Set<SelectionClaim>;
    editor?: SelectionClaim;
    latestSubmission?: SelectionClaim;
}

type InsertOutcome = readerActions.note.insertResult.Outcome;

function sameSelection(a: IReadingSelectionSnapshot, b: IReadingSelectionSnapshot) {
    return a.webviewId === b.webviewId && a.href === b.href && a.documentInstanceId === b.documentInstanceId &&
        a.selectionGeneration === b.selectionGeneration && sameRanges(a.rangeInfo, b.rangeInfo);
}

function* createBookmark({ payload }: annotations.createBookmark.TAction, claims: SelectionClaims) {
    const pubId = yield* selectTyped((state: IReaderRootState) => state.reader.info.publicationIdentifier);
    const action = readerActions.note.addUpdate.build(pubId, { ...payload });
    const target = payload.locatorExtended;
    const selection = target?.selectionInfo && sameRanges(target.locator.locations.caretInfo?.rangeInfo, target.selectionInfo.rangeInfo) ?
        captureReadingSelection(target) : undefined;
    if (!selection) {
        yield* putTyped(action);
        return;
    }
    const result = yield* callTyped(insertSelectionNote, action);
    if (result === "inserted" && !Array.from(claims.pending).some(claim => sameSelection(claim.selection, selection))) {
        yield* callTyped(clearReadingSelectionIfCurrent, selection);
    }
}

function* insertSelectionNote(
    action: readerActions.note.addUpdate.TAction | readerActions.note.saveAnnotation.TAction,
    previousUnconfirmed = false,
): SagaGenerator<InsertOutcome> {
    const { uuid, attemptId } = action.type === readerActions.note.saveAnnotation.ID ?
        { uuid: action.payload.note.uuid, attemptId: action.payload.attemptId } :
        { uuid: action.payload.newNote.uuid, attemptId: undefined };
    const identifier = yield* selectTyped((state: IReaderRootState) => state.win.identifier);
    // Subscribe before dispatch. A late reply for the same note from a previous
    // attempt cannot resolve this listener, even if middleware clones the action.
    const results = yield* actionChannelTyped(
        (reply: { type: string; payload?: { uuid?: string; attemptId?: string }; destination?: { identifier?: string } }):
            reply is readerActions.note.insertResult.TAction =>
            reply.type === readerActions.note.insertResult.ID && reply.payload?.uuid === uuid &&
            reply.payload.attemptId === attemptId && reply.destination?.identifier === identifier,
    );
    try {
        try {
            yield* putTyped(action);
        } catch (e) {
            debug("Cannot dispatch note insert", uuid, e);
            // A retry that never reached main cannot resolve an earlier timeout.
            return previousUnconfirmed ? "unconfirmed" : "failed";
        }
        const { result } = yield* raceTyped({
            result: takeTyped(results),
            timeout: delayTyped(10_000),
        });
        if (!result) return "unconfirmed";
        const { payload } = result;
        if (action.type === readerActions.note.saveAnnotation.ID &&
            (payload.outcome === "inserted" || payload.outcome === "matched")) {
            // The publication broadcast can be lost independently of this reply.
            if (!("note" in payload) || payload.note?.uuid !== uuid) return "unconfirmed";
            yield* putTyped(readerActions.note.addUpdate.committed(action.destination.publicationIdentifier, payload.note));
        }
        return payload.outcome;
    } finally {
        results.close();
    }
}

function* saveAnnotation(
    publicationIdentifier: string, note: INoteState, transactionId: string, firstAttempt: string,
): SagaGenerator<boolean> {
    const deletesNote = (action: { type: string; payload?: { note?: INoteState } }): action is readerActions.note.remove.TAction =>
        action.type === readerActions.note.remove.ID && action.payload?.note?.uuid === note.uuid && action.payload.note.created === note.created;
    let attemptId = firstAttempt;
    let retry = false;
    let uncertain = false;
    while (true) {
        const request = readerActions.note.saveAnnotation.build(publicationIdentifier, note, attemptId, retry);
        const { outcome, removed }: { outcome?: InsertOutcome; removed?: readerActions.note.remove.TAction } = yield* raceTyped({
            outcome: callTyped(insertSelectionNote, request, uncertain),
            removed: takeTyped(deletesNote),
        });
        // A delayed confirmation or a retry must not restore a deleted note.
        if (removed || outcome === "inserted" || outcome === "matched") {
            yield* putTyped(annotations.saveSucceeded(transactionId, note.uuid, attemptId));
            return !removed;
        }

        uncertain = outcome === "unconfirmed";
        yield* putTyped(annotations.saveFailed(transactionId, note.uuid, attemptId, outcome));

        const failed = yield* selectTyped((state: IReaderRootState) => state.annotation.failedSaves[transactionId]);
        if (failed?.attemptId === attemptId) {
            const decision = yield* takeTyped((action: { type: string; payload?: { transactionId?: string; attemptId?: string; note?: INoteState } }) =>
                (uncertain && deletesNote(action)) ||
                (action.type === annotations.RETRY_REQUESTED || action.type === annotations.DISCARDED) &&
                action.payload?.transactionId === transactionId && action.payload.attemptId === attemptId);
            if (decision.type === readerActions.note.remove.ID) {
                yield* putTyped(annotations.discarded(transactionId, attemptId));
                return false;
            }
        }

        const pending = yield* selectTyped((state: IReaderRootState) => state.annotation.pendingSaves[transactionId]);
        if (!pending || pending.noteUuid !== note.uuid || pending.attemptId === attemptId) return false;
        attemptId = pending.attemptId;
        retry = true;
    }
}

function* startAnnotation(
    candidate: MiniLocatorExtended, claims: SelectionClaims, { fromKeyboard, quick: quickShortcut }: annotations.trigger.TAction["payload"],
): SagaGenerator<void> {
    const { annotation, reader: { config } } = yield* selectTyped((state: IReaderRootState) => state);
    if (annotation.draft) return;

    const quick = quickShortcut || config.annotation_popoverNotOpenOnNoteTaking;
    const selection = captureReadingSelection(candidate);
    if (selection) {
        // A successful insert can precede the guest's clear notification.
        // Only a new selection (even at identical offsets) can be saved again.
        if (quick && claims.latestSubmission && sameSelection(claims.latestSubmission.selection, selection)) return;
        if (quick && Array.from(claims.pending).some(claim => sameSelection(claim.selection, selection))) return;
    } else if (quick && [...Object.values(annotation.pendingSaves), ...Object.values(annotation.failedSaves)]
        .some(({ draft }) => equals(draft.locatorExtended, candidate))) {
        // Without a selection generation, keep the same report tied to its
        // original UUID until confirmation or explicit discard.
        return;
    }

    const transactionId = uuidv4();
    const draft: IAnnotationDraft = {
        transactionId, locatorExtended: clone(candidate), quote: candidate.selectionInfo.cleanText, fromKeyboard,
        fields: {
            color: { ...config.annotation_defaultColor }, drawType: config.annotation_defaultDrawType,
            textualValue: "", tags: [],
        },
    };
    const claim = selection ? { selection, ownsCleanup: true } : undefined;
    if (claim) claims.pending.add(claim);
    if (!quick) claims.editor = claim;
    let saved = false;
    try {
        yield* putTyped(annotations.started(draft, quick));
        if (!quick) {
            const active = yield* selectTyped((state: IReaderRootState) => state.annotation.draft);
            if (active?.transactionId === transactionId) {
                yield* takeTyped((action: { type: string; payload?: { transactionId?: string } }) =>
                    (action.type === annotations.CANCELLED || action.type === annotations.SAVE_REQUESTED) &&
                    action.payload?.transactionId === transactionId);
            }
        }

        // Only the reducer's accepted submission can write. A cancelled draft,
        // a rejected open, or another editor's callbacks cannot reach the insert.
        const pending = yield* selectTyped((state: IReaderRootState) => state.annotation.pendingSaves[transactionId]);
        if (!pending) return;
        // An open editor temporarily protects its selection. Only a submitted
        // replacement supersedes the older save, so Cancel needs no cleanup.
        if (claim) {
            if (claims.editor === claim) claims.editor = undefined;
            for (const previous of claims.pending) {
                if (previous !== claim && sameSelection(previous.selection, selection)) previous.ownsCleanup = false;
            }
        }
        claims.latestSubmission = claim;
        const { noteUuid, attemptId, draft: { fields, locatorExtended } } = pending;
        const { creator, reader: { noteTotalCount, info } } = yield* selectTyped((state: IReaderRootState) => state);
        // Freeze the complete note once. Creator, creation time, index and
        // location must all survive a retry while another draft is active.
        const note: INoteState = {
            uuid: noteUuid, locatorExtended, index: noteTotalCount.state + 1,
            color: fields.color, textualValue: fields.textualValue, tags: fields.tags,
            drawType: EDrawType[fields.drawType] ?? EDrawType.solid_background,
            creator: clone(creator), created: Date.now(), group: "annotation",
        };
        saved = yield* callTyped(saveAnnotation, info.publicationIdentifier, note, transactionId, attemptId);
        if (!saved) return;
        yield* spawnTyped(function*() {
            yield* callTyped(logEvent, readerAnalyticsEvents.annotate);
        });
        if (claim?.ownsCleanup && (!claims.editor || !sameSelection(claims.editor.selection, claim.selection))) {
            yield* callTyped(clearReadingSelectionIfCurrent, claim.selection);
        }
    } finally {
        if (claim) claims.pending.delete(claim);
        if (claims.editor === claim) claims.editor = undefined;
        if (!saved && claims.latestSubmission === claim) claims.latestSubmission = undefined;
    }
}

function* annotationButtonTrigger(action: annotations.trigger.TAction, claims: SelectionClaims) {

    const ttsState = yield* selectTyped((state: IReaderRootState) => state.reader.tts.state);
    const mediaOverlaysState = yield* selectTyped((state: IReaderRootState) => state.reader.mediaOverlay.state);

    if (ttsState !== TTSStateEnum.STOPPED ||
        mediaOverlaysState !== MediaOverlaysStateEnum.STOPPED
    ) {
        yield* putTyped(
            toastActions.openRequest.build(
                ToastType.Info,
                getTranslator().__("message.notifications.annotationStopPlayback"),
            ),
        );
        return;
    }

    const defaultDrawView = yield* selectTyped((state: IReaderRootState) => state.reader.config.annotation_defaultDrawView);
    if (defaultDrawView === "hide"
        // SKIP ENTIRELY, see ABOVE
        // ttsState === TTSStateEnum.STOPPED &&
        // mediaOverlaysState === MediaOverlaysStateEnum.STOPPED
    ) { // NOT "margin" or "annotation"
        yield* putTyped(readerActions.setConfig.build({ annotation_defaultDrawView: "annotation" }));

        const currentLocation = yield* selectTyped((state: IReaderRootState) => state.reader.locator);
        const href1 = currentLocation?.locator?.href;
        const href2 = currentLocation?.secondWebViewHref;
        yield* putTyped(readerLocalActionLocatorHrefChanged.build(href1, href1, href2, href2));
    }

    const locatorExtended = yield* selectTyped((state: IReaderRootState) => state.reader.locator);
    if (!isCurrentReadingSelection(locatorExtended)) {
        debug("annotationBtnTriggerRequestedAction received");
        // trigger a Toast notification to user
        yield* putTyped(
            toastActions.openRequest.build(
                ToastType.Info,
                getTranslator().__("reader.annotations.noSelectionToast"),
            ),
        );
        return ;
    }

    debug("annotation trigger btn requested, create annotation");
    yield* callTyped(startAnnotation, locatorExtended, claims, action.payload);

}

function* setLocator(action: readerActions.setLocator.TAction, claims: SelectionClaims) {

    const locatorExtended = action.payload;
    const { selectionInfo, selectionIsNew } = locatorExtended;

    if (!isCurrentReadingSelection(locatorExtended)) {
        return;
    }

    debug(`${selectionIsNew ? "New" : "Old"} Selection Requested ! [${selectionInfo.cleanText.slice(0, 50)}...]`);

    // check the boolean value of annotation_noteAutomaticallyCreatedOnNoteTakingAKASerialAnnotator
    const annotation_noteAutomaticallyCreatedOnNoteTakingAKASerialAnnotator = (window as any).__annotation_noteAutomaticallyCreatedOnNoteTakingAKASerialAnnotator || false;

    if (annotation_noteAutomaticallyCreatedOnNoteTakingAKASerialAnnotator) {
        yield* callTyped(startAnnotation, locatorExtended, claims, { fromKeyboard: true, quick: false });
        return;
    }
}

function* readerStart() {

    debug("iframe reader viewport waiting to start...");

    yield* allTyped([
        takeTyped(readerActions.setLocator.ID),
        takeTyped(winCommonActions.initSuccess.ID),
    ]);

    // divina,
    const { info, locator } = yield* selectTyped((state: IReaderRootState) => state.reader);
    // typeof divina !== "undefined" ||
    const skip = info?.publicationView?.isDivina ||
        locator?.audioPlaybackInfo || info?.publicationView?.isAudio ||
        info?.publicationView?.isPDF;
    if (skip) {
        // divina,
        debug("readerStart SKIP annot", skip, info?.publicationView?.isDivina, locator?.audioPlaybackInfo, info?.publicationView?.isAudio, info?.publicationView?.isPDF);
        return;
    }

    debug("annotation iframe reader viewport is started and ready to annotate, we draws all the annotation for the first time with 'highlightsDrawMargin' enabled");

    const { annotation_defaultDrawView } = yield* selectTyped((state: IReaderRootState) => state.reader.config);
    if (annotation_defaultDrawView === "margin") {
        highlightsDrawMargin(["annotation", "bookmark"]);
    } else {
        highlightsDrawMargin(["bookmark"]);
    }

    const notes = yield* selectTyped((store: IReaderRootState) => store.reader.note);
    const noteUUID = notes.map(({ uuid }) => ({ uuid }));

    // const annotations = yield* selectTyped((store: IReaderRootState) => store.reader.annotation);
    // const annotationsUuids = annotations.map(([_, annotationState]) => ({ uuid: annotationState.uuid }));
    yield* putTyped(readerLocalActionHighlights.handler.pop.build(noteUUID));

    const notesWithLocator = notes.filter((note): note is INoteState & { locatorExtended: MiniLocatorExtended } => !!note.locatorExtended);
    const notesHighlighted = notesWithLocator.map((note): IHighlightHandlerState => {

        return {
            uuid: note.uuid,
            href: note.locatorExtended.locator.href,
            def: {
                textPopup: note.textualValue ? {
                    text: note.textualValue,
                    dir: "ltr", // TODO
                    lang: "en", // TODO
                } : undefined,
                selectionInfo: note.group === "bookmark" ? {
                    textFragment: undefined,
                    rangeInfo: note.locatorExtended.locator.locations.caretInfo?.rangeInfo || {
                        startContainerElementCssSelector: note.locatorExtended.locator.locations.cssSelector,
                        // startContainerElementCFI: undefined,
                        startContainerElementXPath: undefined,
                        startContainerChildTextNodeIndex: -1,
                        startOffset: -1,
                        endContainerElementCssSelector: note.locatorExtended.locator.locations.cssSelector,
                        // endContainerElementCFI: undefined,
                        endContainerElementXPath: undefined,
                        endContainerChildTextNodeIndex: -1,
                        endOffset: -1,
                        cfi: undefined,
                    },
                    cleanBefore: note.locatorExtended.locator.locations.caretInfo?.cleanBefore || note.locatorExtended.locator.text?.before || "",
                    cleanText: note.locatorExtended.locator.locations.caretInfo?.cleanText || note.locatorExtended.locator.text?.highlight || note.locatorExtended.locator.title || "",
                    cleanAfter: note.locatorExtended.locator.locations.caretInfo?.cleanAfter || note.locatorExtended.locator.text?.after || "",
                    rawBefore: note.locatorExtended.locator.locations.caretInfo?.rawBefore || note.locatorExtended.locator.text?.beforeRaw || "",
                    rawText: note.locatorExtended.locator.locations.caretInfo?.rawText || note.locatorExtended.locator.text?.highlightRaw || note.locatorExtended.locator.title || "",
                    rawAfter: note.locatorExtended.locator.locations.caretInfo?.rawAfter || note.locatorExtended.locator.text?.afterRaw || "",
                } : {
                    textFragment: undefined,
                    rangeInfo: note.locatorExtended.selectionInfo?.rangeInfo || {
                        startContainerElementCssSelector: note.locatorExtended.locator.locations.cssSelector,
                        // startContainerElementCFI: undefined,
                        startContainerElementXPath: undefined,
                        startContainerChildTextNodeIndex: -1,
                        startOffset: -1,
                        endContainerElementCssSelector: note.locatorExtended.locator.locations.cssSelector,
                        // endContainerElementCFI: undefined,
                        endContainerElementXPath: undefined,
                        endContainerChildTextNodeIndex: -1,
                        endOffset: -1,
                        cfi: undefined,
                    },
                    cleanBefore: note.locatorExtended.selectionInfo?.cleanBefore || note.locatorExtended.locator.text?.before || "",
                    cleanText: note.locatorExtended.selectionInfo?.cleanText || note.locatorExtended.locator.text?.highlight || "",
                    cleanAfter: note.locatorExtended.selectionInfo?.cleanAfter || note.locatorExtended.locator.text?.after || "",
                    rawBefore: note.locatorExtended.selectionInfo?.rawBefore || note.locatorExtended.locator.text?.beforeRaw || "",
                    rawText: note.locatorExtended.selectionInfo?.rawText || note.locatorExtended.locator.text?.highlightRaw || "",
                    rawAfter: note.locatorExtended.selectionInfo?.rawAfter || note.locatorExtended.locator.text?.afterRaw || "",
                },
                color: { ...note.color },
                group: note.group,
                drawType: Number(note.drawType),
            },
        };
    });

    debug(`${notesHighlighted.length} note(s) to draw`);

    yield* putTyped(readerLocalActionHighlights.handler.push.build(notesHighlighted));

    debug(`${notesHighlighted.length} note(s) drawn`);
}

function* captureHightlightDrawMargin(action: readerActions.setConfig.TAction) {

    const { annotation_defaultDrawView } = action.payload;
    if (!annotation_defaultDrawView) return ;

    // divina,
    const { info, locator } = yield* selectTyped((state: IReaderRootState) => state.reader);
    // typeof divina !== "undefined" ||
    const skip = info?.publicationView?.isDivina ||
        locator?.audioPlaybackInfo || info?.publicationView?.isAudio ||
        info?.publicationView?.isPDF;
    if (skip) {
        // divina,
        debug("captureHightlightDrawMargin SKIP annot", skip, info?.publicationView?.isDivina, locator?.audioPlaybackInfo, info?.publicationView?.isAudio, info?.publicationView?.isPDF);
        return;
    }

    debug(`captureHightlightDrawMargin : readerLocalActionSetConfig CHANGED apply=${annotation_defaultDrawView}`);
    if (annotation_defaultDrawView === "margin") {
        highlightsDrawMargin(["annotation", "bookmark"]);
    } else {
        highlightsDrawMargin(["bookmark"]);
    }
}

export const saga = () => {
    const claims: SelectionClaims = { pending: new Set() };
    return allTyped([
        takeSpawnEvery(
            readerActions.setConfig.ID,
            captureHightlightDrawMargin,
            (e) => console.error("readerLocalActionSetConfig", e),
        ),
        takeSpawnEvery(
            annotations.createBookmark.ID,
            (action) => createBookmark(action, claims),
            (e) => console.error("annotations.createBookmark", e),
        ),
        takeSpawnEvery(
            readerActions.note.addUpdate.ID,
            noteAddUpdate,
            (e) => console.error("readerLocalActionNoteUpdate", e),
        ),
        takeSpawnEvery(
            readerActions.note.remove.ID,
            noteRemove,
            (e) => console.error("readerLocalActionNoteRemove", e),
        ),
        takeSpawnEvery(
            readerActions.setLocator.ID,
            (action) => setLocator(action, claims),
            (e) => console.error("readerActions.setLocator", e),
        ),
        takeSpawnEvery(
            annotations.trigger.ID,
            (action) => annotationButtonTrigger(action, claims),
            (e) => console.error("annotations.trigger", e),
        ),
        spawnLeading(
            readerStart,
            (e) => console.error("readerStart", e),
        ),
    ]);
};
