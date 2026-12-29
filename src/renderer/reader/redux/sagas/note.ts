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
import { readerLocalActionAnnotations, readerLocalActionHighlights, readerLocalActionLocatorHrefChanged } from "../actions";
import { spawnLeading } from "readium-desktop/common/redux/sagas/spawnLeading";
import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { winCommonActions } from "readium-desktop/common/redux/actions";
import { readerActions, toastActions } from "readium-desktop/common/redux/actions";
import { ToastType } from "readium-desktop/common/models/toast";

import { captureReadingSelection, clearReadingSelectionIfCurrent, highlightsDrawMargin, IReadingSelectionSnapshot, isCurrentReadingSelection, MediaOverlaysStateEnum, TTSStateEnum } from "@r2-navigator-js/electron/renderer";
import { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";

import { IColor } from "@r2-navigator-js/electron/common/highlight";
import { sameRanges } from "@r2-navigator-js/electron/common/selection";
import { IHighlightHandlerState } from "readium-desktop/common/redux/states/renderer/highlight";
import { getTranslator } from "readium-desktop/common/services/translator";
import { EDrawType, INoteState, TDrawType } from "readium-desktop/common/redux/states/renderer/note";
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

function* createBookmark({ payload }: readerLocalActionAnnotations.createBookmark.TAction) {
    const pubId = yield* selectTyped((state: IReaderRootState) => state.reader.info.publicationIdentifier);
    const action = readerActions.note.addUpdate.build(pubId, { ...payload });
    const target = payload.locatorExtended;
    // A bookmark only consumes a selection when the user bookmarked that exact
    // range. Position-only bookmarks and other formats keep the normal insert.
    const selection = target?.selectionInfo && sameRanges(target.locator.locations.caretInfo?.rangeInfo, target.selectionInfo.rangeInfo) ?
        captureReadingSelection(target) : undefined;
    if (selection) {
        yield* callTyped(insertSelectionNote, action, selection);
    } else {
        yield* putTyped(action);
    }
}

// The generator owns one transaction. Only its durable target enters the note.
//
//   guest Range A -> capture locator + snapshot A -> editing -> cancel (done)
//                                         |             |
//                              quick save / bookmark   Save
//                                         +------v------+
//                                             saving
//   reader saga           Redux / sync                  main
//   keep A locally -----> addUpdate(note N) ----------> SQLite INSERT
//                          |                               |
//                          +-> draw in each reader         |
//   wait for UUID N <----- insertResult(N, inserted) <-----+
//     success -> clearIfCurrent(A) in the originating guest
//     failure / timeout -> leave the selection alone
//
// N is allocated before dispatch. Even next({ ...action }) preserves N.
// Imports, updates and remounts can draw without ever owning a transaction.
function* createAnnotation(
    locatorExtended: MiniLocatorExtended, selection: IReadingSelectionSnapshot | undefined,
    color: IColor, comment: string, drawType: TDrawType, tags: string[],
) {

    const creator = yield* selectTyped((state: IReaderRootState) => state.creator);

    debug(`Create an annotation for, [${locatorExtended.selectionInfo.cleanText.slice(0, 10)}]`);

    const noteTotalCount = yield* selectTyped((state: IReaderRootState) => state.reader.noteTotalCount.state);
    const { publicationIdentifier } = yield* selectTyped((state: IReaderRootState) => state.reader.info);
    const action = readerActions.note.addUpdate.build(publicationIdentifier, {
        color,
        textualValue: comment,
        index: noteTotalCount + 1,
        locatorExtended,
        drawType: EDrawType[drawType] || EDrawType.solid_background,
        tags,
        creator: clone(creator),
        created: (new Date()).getTime(),
        group: "annotation",
    });
    yield* callTyped(insertSelectionNote, action, selection);
}

function* insertSelectionNote(action: readerActions.note.addUpdate.TAction, selection: IReadingSelectionSnapshot | undefined) {
    const { uuid, group } = action.payload.newNote;
    // Subscribe before dispatch so even an immediate reply is buffered. The
    // editor can close and a second save can start while this one is pending.
    const results = yield* actionChannelTyped(
        (reply: { type: string; payload?: { uuid?: string } }): reply is readerActions.note.insertResult.TAction =>
            reply.type === readerActions.note.insertResult.ID && reply.payload?.uuid === uuid,
    );
    try {
        yield* putTyped(action);
        if (group === "annotation") {
            yield* putTyped(readerLocalActionAnnotations.enableMode.build(false, undefined, undefined));
        }

        const { result } = yield* raceTyped({
            result: takeTyped(results),
            timeout: delayTyped(10_000),
        });
        if (!result?.payload.inserted) {
            debug("Note insert failed or timed out", uuid);
            return;
        }
        if (group === "annotation") {
            yield* spawnTyped(function*() {
                yield* callTyped(logEvent, readerAnalyticsEvents.annotate);
            });
        }
        if (selection) {
            yield* callTyped(clearReadingSelectionIfCurrent, selection);
        }
    } finally {
        results.close();
    }
}

function* newLocatorEditAndSaveTheNote(candidate: MiniLocatorExtended, fromKeyboard: boolean): SagaGenerator<void> {
    // takeSpawnEvery can start a worker per shortcut. Saga broadcasts createNote
    // to all matching listeners, so two open drafts could both consume one Save.
    // Once the editor closes, its insert can still await its own UUID.
    if (yield* selectTyped((state: IReaderRootState) => state.annotation.enable)) return;

    // locEventID validates the report at entry. Freeze the target before waiting
    // for Save so a scroll cannot invalidate it or a new selection retarget it.
    const locatorExtended = clone(candidate);
    const selection = captureReadingSelection(candidate);
    const defaultColor = yield* selectTyped((state: IReaderRootState) => state.reader.config.annotation_defaultColor);
    const defaultDrawType = yield* selectTyped((state: IReaderRootState) => state.reader.config.annotation_defaultDrawType);

    // check the boolean value of annotation_popoverNotOpenOnNoteTaking
    const annotation_popoverNotOpenOnNoteTaking = yield* selectTyped((state: IReaderRootState) => state.reader.config.annotation_popoverNotOpenOnNoteTaking);
    if (annotation_popoverNotOpenOnNoteTaking) {
        yield* callTyped(createAnnotation, locatorExtended, selection, {...defaultColor}, "", defaultDrawType, []);
        return;
    }

    yield* putTyped(readerLocalActionAnnotations.enableMode.build(true, locatorExtended, fromKeyboard));

    // Open and close share enableMode.ID. Redux-Saga marks actions dispatched by
    // put() with a non-enumerable SAGA_ACTION property. Middleware before Saga
    // can change when stdChannel delivers our own open action to subscribers.
    //
    //                 put(enableMode(true)) dispatches A
    //                    /                          \
    //           next(A)                         next({ ...A })
    //           SAGA_ACTION retained            SAGA_ACTION dropped
    //           reducer opens editor            reducer opens editor
    //           stdChannel delivers A           asap queues the copy
    //           race subscribes                 race subscribes
    //           waits for user                  queue delivers open to race
    //                                                     |
    //                   +---------------------------------+-----------------+
    //                   |                                                   |
    //   Old take(enableMode.ID)                             Require enable === false
    //   open wins the cancellation branch                   ignore open, keep waiting
    //   race cancels the Save listener                      createNote -> save
    //   editor stays visible but Save is lost               enableMode(false) -> cancel
    //
    // The scheduler is busy running put(), so the generator can resume before
    // the queue drains in the same JS turn. Match an explicit close regardless
    // of delivery order. See test/renderer/reader/annotationTransaction.test.ts.
    const { cancelAction, noteTakenAction } = yield* raceTyped({
        cancelAction: takeTyped((action: { type: string; payload?: { enable?: boolean } }) =>
            action.type === readerLocalActionAnnotations.enableMode.ID && action.payload?.enable === false),
        noteTakenAction: takeTyped(readerLocalActionAnnotations.createNote.build),
    });

    if (cancelAction) {
        debug("annotation canceled and not saved [not created]");
        return;
    }
    const { color, textualValue, drawType, tags } = noteTakenAction.payload;
    yield* callTyped(createAnnotation, locatorExtended, selection, color, textualValue, EDrawType[drawType] as TDrawType, tags);
}

function* annotationButtonTrigger(action: readerLocalActionAnnotations.trigger.TAction) {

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
    yield* callTyped(newLocatorEditAndSaveTheNote, locatorExtended, action.payload.fromKeyboard);

}

function* setLocator(action: readerActions.setLocator.TAction) {

    const locatorExtended = action.payload;
    const { selectionInfo, selectionIsNew } = locatorExtended;

    if (!isCurrentReadingSelection(locatorExtended)) {
        return;
    }

    debug(`${selectionIsNew ? "New" : "Old"} Selection Requested ! [${selectionInfo.cleanText.slice(0, 50)}...]`);

    // check the boolean value of annotation_noteAutomaticallyCreatedOnNoteTakingAKASerialAnnotator
    const annotation_noteAutomaticallyCreatedOnNoteTakingAKASerialAnnotator = (window as any).__annotation_noteAutomaticallyCreatedOnNoteTakingAKASerialAnnotator || false;

    if (annotation_noteAutomaticallyCreatedOnNoteTakingAKASerialAnnotator) {
        yield* callTyped(newLocatorEditAndSaveTheNote, locatorExtended, true);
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

export const saga = () =>
    allTyped([
        takeSpawnEvery(
            readerActions.setConfig.ID,
            captureHightlightDrawMargin,
            (e) => console.error("readerLocalActionSetConfig", e),
        ),
        takeSpawnEvery(
            readerLocalActionAnnotations.createBookmark.ID,
            createBookmark,
            (e) => console.error("readerLocalActionAnnotations.createBookmark", e),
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
            setLocator,
            (e) => console.error("readerActions.setLocator", e),
        ),
        takeSpawnEvery(
            readerLocalActionAnnotations.trigger.ID,
            annotationButtonTrigger,
            (e) => console.error("readerLocalActionAnnotations.trigger", e),
        ),
        spawnLeading(
            readerStart,
            (e) => console.error("readerStart", e),
        ),
    ]);
