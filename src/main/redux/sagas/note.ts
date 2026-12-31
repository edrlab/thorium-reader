// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { dialog } from "electron";
import { buildPublicationUserAnalyticsParams, publicationAnalyticsEvents } from "readium-desktop/common/analytics/publication";
import { ToastType } from "readium-desktop/common/models/toast";
import { SenderType, WithSender } from "readium-desktop/common/models/sync";
import { annotationActions, readerActions, toastActions } from "readium-desktop/common/redux/actions";
import { getLibraryWindowFromDi, getReaderWindowFromDi } from "readium-desktop/main/di";
import { error } from "readium-desktop/main/tools/error";
import { SagaGenerator } from "typed-redux-saga";
import { call as callTyped, put as putTyped, select as selectTyped, take as takeTyped, delay as delayTyped, all as allTyped } from "typed-redux-saga/macro";
import { hexToRgb } from "readium-desktop/common/rgb";
import { readiumAnnotationDrawType } from "readium-desktop/common/readium/annotation/converter";
import { __READIUM_ANNOTATION_AJV_ERRORS, isCFIFragmentSelector, isCssSelector, isEPUBCFISelector, isFragmentSelector, isIReadiumAnnotationSet, isLegacyCfiSelector, isTextPositionSelector, isTextQuoteSelector, normalizeReadiumAnnotationTags } from "readium-desktop/common/readium/annotation/annotationModel.type";
import path from "node:path";
import { getPublication } from "./api/publication/getPublication";
import { Publication as R2Publication } from "@r2-shared-js/models/publication";
import { TaJsonDeserialize } from "@r2-lcp-js/serializable";
import { tryCatchSync } from "readium-desktop/utils/tryCatch";
import { uuidv4 } from "readium-desktop/utils/uuid";
import { takeSpawnLatest } from "readium-desktop/common/redux/sagas/takeSpawnLatest";
import { getTranslator } from "readium-desktop/common/services/translator";
import type { AnnotationSaveResult } from "readium-desktop/common/redux/states/renderer/annotation";
import { INoteState, NOTE_DEFAULT_COLOR, noteColorCodeToColorSet, noteColorSetToColorCode } from "readium-desktop/common/redux/states/renderer/note";
import { takeSpawnLeading } from "readium-desktop/common/redux/sagas/takeSpawnLeading";
import { takeSpawnEvery } from "readium-desktop/common/redux/sagas/takeSpawnEvery";
import { sqliteSaveAnnotation, sqliteTableNoteDelete, sqliteTableNoteDeleteWherePubId, sqliteTableNoteInsert, sqliteTableNoteUpdate, sqliteTableSelectAllNotesWherePubId } from "readium-desktop/main/db/sqlite/note";
import { publicationActions as publicationActionsFromMainAction, winActions } from "../actions";
import type { RootState } from "../states";
import { EXT_ANNOTATIONS, EXT_ANNOTATIONS_LEGACY } from "readium-desktop/common/extension";
import { resolveReadiumAnnotationSourceHref } from "readium-desktop/common/readium/annotation/sourceHref";
import { spawnPublicationAnalyticsEvent } from "./analyticsPublication";
import { TAnalyticsEventParams } from "readium-desktop/common/api/interface/analyticsApi.interface";
import { readAnnotationSetFile } from "readium-desktop/main/w3c/annotations/read";

// Logger
const filename_ = "readium-desktop:main:saga:annotationsImporter";
const debug = debug_(filename_);
debug("_");

export function* getNotesFromMainWinState(publicationIdentifier: string): SagaGenerator<INoteState[]> {

    let notes: INoteState[] = [];

    notes = yield* callTyped(() => sqliteTableSelectAllNotesWherePubId(publicationIdentifier));
    // const sessionReader = yield* selectTyped((state: RootState) => state.win.session.reader);
    // const winSessionReaderStateArray = Object.values(sessionReader).filter((v) => v.publicationIdentifier === publicationIdentifier);
    // if (winSessionReaderStateArray.length) {
    //     const winSessionReaderStateFirst = winSessionReaderStateArray[0]; // TODO: get the first only !?!
    //     notes = winSessionReaderStateFirst?.reduxState?.note || [];

    //     debug("current publication AnnotationsList come from the readerSession (there are one or many readerWin currently open)");
    // } else {
    //     const sessionRegistry = yield* selectTyped((state: RootState) => state.win.registry.reader);
    //     if (Object.keys(sessionRegistry).find((v) => v === publicationIdentifier)) {
    //         notes = sessionRegistry[publicationIdentifier]?.reduxState?.note || [];

    //         debug("current publication AnnotationsList come from the readerRegistry (no readerWin currently open)");
    //     }
    // }
    // debug("There are", notes.length, "annotation(s) loaded from the current publicationIdentifier");
    // if (!notes.length) {
    //     debug("Be careful, there are no annotation loaded for this publication!");
    // }

    return notes;
}

function* pushNotesFromMainWindow(publicationIdentifier: string, notes: INoteState[]): SagaGenerator<void> {

    for (const note of notes) {
        yield* delayTyped(1);
        yield* putTyped(readerActions.note.addUpdate.build(publicationIdentifier, note));
    }

    // const sessionReader = yield* selectTyped((state: RootState) => state.win.session.reader);
    // const winSessionReaderStateArray = Object.values(sessionReader).filter((v) => v.publicationIdentifier === publicationIdentifier);

    // if (winSessionReaderStateArray.length) {
    //     // dispatch action

    // } else {
    //     const sessionRegistry = yield* selectTyped((state: RootState) => state.win.registry.reader);
    //     const reduxState = sessionRegistry[publicationIdentifier]?.reduxState || {};
    //     // reduxState.note = [...(reduxState.note || []), ...notes];
    //     const winBound = sessionRegistry[publicationIdentifier]?.windowBound || { height: WINDOW_MIN_HEIGHT, width: WINDOW_MIN_WIDTH, x: 0, y: 0 };

    //     yield* putTyped(winActions.registry.registerReaderPublication.build(
    //         publicationIdentifier,
    //         winBound,
    //         reduxState),
    //     );
    // }
}

function* importAnnotationSet(action: annotationActions.importAnnotationSet.TAction): SagaGenerator<void> {

    const { payload: { publicationIdentifier, winId } } = action;
    debug("Start annotations Importer");
    const { __ } = getTranslator();

    const readerPublicationIdentifier = winId ? publicationIdentifier : undefined; // if undefined toast notification will be displayed in library win
    const currentTimestamp = (new Date()).getTime();

    const win = winId ? getReaderWindowFromDi(winId) : getLibraryWindowFromDi();

    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
        debug("ERROR!! No Browser window !!! exit");
        return;
    }

    let filePath = "";
    let analyticsParams: TAnalyticsEventParams | undefined;
    try {

        debug("Open ShowOpenDialog and ask to user the filePath");
        const res = yield* callTyped(() => dialog.showOpenDialog(win, { filters: [{ extensions: [EXT_ANNOTATIONS.substring(1), EXT_ANNOTATIONS_LEGACY.substring(1)], name: __("reader.marks.annotationsReadium") + ` [${EXT_ANNOTATIONS}, ${EXT_ANNOTATIONS_LEGACY}]` }], properties: ["openFile"] }));

        if (res.canceled) {
            return;
        }
        filePath = res.filePaths[0] || "";
        if (!filePath) {
            return;
        }
    } catch (e) {
        debug("Error!!! to open a file, exit", e);
        yield* putTyped(toastActions.openRequest.build(ToastType.Error, __("message.notifications.annotationImportFailed"), readerPublicationIdentifier, winId));
        return;
    }

    debug("FilePath=", filePath);
    const fileName = path.basename(filePath, path.extname(filePath));

    try {

        // read filePath
        const dataString = yield* callTyped(() => readAnnotationSetFile(filePath));
        const readiumAnnotationFormat = JSON.parse(dataString);
        debug("filePath size=", dataString.length);
        debug("filePath serialized and ready to pass the type checker");

        if (!isIReadiumAnnotationSet(readiumAnnotationFormat)) {

            debug("Error: ", __READIUM_ANNOTATION_AJV_ERRORS);
            yield* putTyped(toastActions.openRequest.build(ToastType.Error, __("message.notifications.annotationImportFailed"), readerPublicationIdentifier, winId));
            return;
        }

        debug("filePath pass the typeChecker (ReadiumAnnotationModelSet)");

        const data = readiumAnnotationFormat;
        let annotationsIncommingArray = data.items;

        if (!annotationsIncommingArray.length) {
            debug("there are no annotations in the file, exit");
            yield* putTyped(toastActions.openRequest.build(ToastType.Info, __("message.annotations.emptyFile"), readerPublicationIdentifier, winId));
            return;
        }


        // Resolve each annotation source independently against the publication spine.
        // An unresolved source is preserved so the annotation can still be imported and exported.

        const pubView = yield* callTyped(getPublication, publicationIdentifier);
        analyticsParams = buildPublicationUserAnalyticsParams(pubView);
        if (pubView.r2PublicationJson) {
            const r2PublicationJson = pubView.r2PublicationJson;
            const r2Publication = TaJsonDeserialize(r2PublicationJson, R2Publication);
            const spineItem = r2Publication.Spine;
            const hrefFromSpineItem = spineItem.map((v) => v.Href);
            debug("Current Publcation (", publicationIdentifier, ") SpineItems(hrefs):", hrefFromSpineItem);
            const annotationsIncommingArraySourceHrefs = annotationsIncommingArray.map(({ target: { source } }) => source);
            debug("Incomming Annotations target.source(hrefs):", annotationsIncommingArraySourceHrefs);
            annotationsIncommingArray = annotationsIncommingArray.map((annotation) => {
                const sourceHref = annotation.target.source;
                // The reader resource cache looks up documents by the exact spine href.
                // Normalize imported annotation sources before storing them in notes.
                const spineHref = resolveReadiumAnnotationSourceHref(sourceHref, hrefFromSpineItem);

                if (!spineHref) {
                    debug(`Cannot resolve incomming annotation target.source href: "${sourceHref}"; preserve the original target`);
                    return annotation;
                }

                if (sourceHref !== spineHref) {
                    debug(`Normalize incomming annotation target.source href: "${sourceHref}" => "${spineHref}"`);
                }

                return {
                    ...annotation,
                    target: {
                        ...annotation.target,
                        source: spineHref,
                    },
                };
            });
        } else {
            debug("ERROR: the publication doesn't have an r2PublicationJson value !!");
            yield* putTyped(toastActions.openRequest.build(ToastType.Error, __("message.notifications.annotationPublicationUnavailable"), readerPublicationIdentifier, winId));
            return;
        }


        debug("Annotation target.source resolution completed, let's continue the importation");

        // OK publication identified
        const notes = yield* callTyped(getNotesFromMainWinState, publicationIdentifier);

        const annotationsParsedNoConflictArray: INoteState[] = [];
        const annotationsParsedConflictOlderArray: INoteState[] = [];
        const annotationsParsedConflictNewerArray: INoteState[] = [];
        const annotationsParsedAllArray: INoteState[] = [];

        debug("There are", annotationsIncommingArray.length, "incomming annotations to be imported");

        // loop on each annotation to check conflicts and import it
        for (const incommingAnnotation of annotationsIncommingArray) {
            const creator = incommingAnnotation.creator;
            const importedTags = normalizeReadiumAnnotationTags(incommingAnnotation.body);

            const uuid = incommingAnnotation.id.split("urn:uuid:")[1] || uuidv4(); // TODO : may not be an uuid format and maybe we should hash the uuid to get a unique identifier based on the original uuid

            const cssSelector = incommingAnnotation.target.selector.find(isCssSelector);
            if (cssSelector) {
                debug(`for ${uuid} a CFI selector is available (${JSON.stringify(cssSelector, null, 4)})`);
            }

            const textQuoteSelector = incommingAnnotation.target.selector.find(isTextQuoteSelector);
            if (textQuoteSelector) {
                debug(`for ${uuid} a CFI selector is available (${JSON.stringify(textQuoteSelector, null, 4)})`);
            }

            const textPositionSelector = incommingAnnotation.target.selector.find(isTextPositionSelector);
            if (textPositionSelector) {
                debug(`for ${uuid} a CFI selector is available (${JSON.stringify(textPositionSelector, null, 4)})`);
            }

            const cfiSelector = incommingAnnotation.target.selector.find(isEPUBCFISelector) || incommingAnnotation.target.selector.find(isLegacyCfiSelector);
            if (cfiSelector) {
                debug(`for ${uuid} a CFI selector is available (${JSON.stringify(cfiSelector, null, 4)})`);
            }

            const fragmentSelectorArray = incommingAnnotation.target.selector.filter(isFragmentSelector);
            const cfiFragmentSelector = fragmentSelectorArray.find(isCFIFragmentSelector);
            if (cfiFragmentSelector) {
                debug(`for ${uuid} a CFI Fragment selector is available (${JSON.stringify(cfiFragmentSelector, null, 4)})`);
            }

            const isResourceBookmark = incommingAnnotation.motivation === "bookmarking";
            if (!(cssSelector || textQuoteSelector || textPositionSelector || cfiFragmentSelector || cfiSelector || isResourceBookmark)) {
                debug(`for ${uuid} no supported selector available; import the note and preserve its original target without a locator`);
            }

            const annotationParsed: INoteState = {
                uuid,
                index: -1, // TODO !!!!
                textualValue: incommingAnnotation.body?.value,
                color: hexToRgb(noteColorSetToColorCode[incommingAnnotation.body?.color] ||
                    noteColorSetToColorCode[noteColorCodeToColorSet[incommingAnnotation.body?.color] || NOTE_DEFAULT_COLOR],
                ),
                drawType: readiumAnnotationDrawType(incommingAnnotation),
                tags: importedTags.length ? importedTags : [fileName],
                modified: incommingAnnotation.modified ? tryCatchSync(() => new Date(incommingAnnotation.modified).getTime(), fileName) : undefined,
                created: tryCatchSync(() => new Date(incommingAnnotation.created).getTime(), fileName) || currentTimestamp,
                creator: creator?.id ? {
                    id: creator.id,
                    urn: creator.id, // readium annotation schema ensure that it is a urn
                    type: creator.type,
                    name: creator.name,
                } : undefined,
                group: incommingAnnotation.motivation === "bookmarking" ? "bookmark" : "annotation",
                readiumAnnotation: {
                    import: { target: incommingAnnotation.target },
                },
            };

            if (annotationParsed.modified) {
                if (annotationParsed.modified > currentTimestamp) {
                    annotationParsed.modified = currentTimestamp;
                }
                if (annotationParsed.created > annotationParsed.modified) {
                    annotationParsed.modified = currentTimestamp;
                }
            }
            if (annotationParsed.created > currentTimestamp) {
                annotationParsed.created = currentTimestamp;
            }

            debug("incomming annotation Parsed And Formated (", annotationParsed.uuid, "), and now ready to be imported in the publication!");
            debug(JSON.stringify(annotationParsed));

            annotationsParsedAllArray.push(annotationParsed);

            const annotationSameUUIDFound = notes.find(({ uuid }) => uuid === annotationParsed.uuid);
            if (annotationSameUUIDFound) {

                if (annotationSameUUIDFound.modified && annotationParsed.modified) {

                    if (annotationSameUUIDFound.modified < annotationParsed.modified) {
                        annotationsParsedConflictNewerArray.push(annotationParsed);
                    }
                    if (annotationSameUUIDFound.modified > annotationParsed.modified) {
                        annotationsParsedConflictOlderArray.push(annotationParsed);
                    }

                } else if (annotationSameUUIDFound.modified) {
                    annotationsParsedConflictOlderArray.push(annotationParsed);

                } else if (annotationParsed.modified) {
                    annotationsParsedConflictNewerArray.push(annotationParsed);
                }
            } else {

                annotationsParsedNoConflictArray.push(annotationParsed);
            }
        }

        if (!annotationsParsedAllArray.length) {

            debug("there are no annotations ready to be imported, exit");
            yield* putTyped(toastActions.openRequest.build(ToastType.Info, __("message.annotations.nothing"), readerPublicationIdentifier, winId));
            return;

        }

        if (!(annotationsParsedConflictNewerArray.length || annotationsParsedConflictOlderArray.length || annotationsParsedNoConflictArray.length)) {

            debug("all annotations are already imported, exit");
            yield* putTyped(toastActions.openRequest.build(ToastType.Info, __("message.annotations.alreadyImported"), readerPublicationIdentifier, winId));
            return;
        }


        // dispatch data to the user modal
        yield* putTyped(annotationActions.importTriggerModal.build(
            {
                about: data.about ? { ...data.about } : undefined,
                title: data.title || "",
                generated: data.generated || "",
                generator: data.generator ? { ...data.generator } : undefined,
                annotationsList: annotationsParsedNoConflictArray,
                annotationsConflictListOlder: annotationsParsedConflictOlderArray,
                annotationsConflictListNewer: annotationsParsedConflictNewerArray,
                winId,
            },
        ));

        // wait the modal confirmation or abort
        const actionConfirmOrAbort = yield* takeTyped(annotationActions.importConfirmOrAbort.build); // not .ID because we need Action return type
        if (!actionConfirmOrAbort?.payload || actionConfirmOrAbort.payload.state === "abort") {
            // aborted

            debug("ABORTED, exit");
            return;
        }

        // const annotationsParsedConflictNeedToBeUpdated = [...annotationsParsedConflictNewerArray, ...annotationsParsedConflictOlderArray];
        const annotationsParsedReadyToBeImportedArray = actionConfirmOrAbort.payload.state === "importNoConflict"
            ? annotationsParsedNoConflictArray
            : [...annotationsParsedNoConflictArray, ...annotationsParsedConflictOlderArray, ...annotationsParsedConflictNewerArray];

        debug("ready to send", annotationsParsedReadyToBeImportedArray.length, "annotation(s) to the annotationImportQueue processed to the reader");


        // push notes to the publicationIdentifier redux-state (reader if open or redux-registry-main state instead)
        yield* callTyped(pushNotesFromMainWindow, publicationIdentifier, annotationsParsedReadyToBeImportedArray);

        // convert range to locator IRangeInfo/selectionInfo
        // ref: https://github.com/readium/r2-navigator-js/blob/a08126622ac87e04200a178cc438fd7e1b256c52/src/electron/renderer/webview/selection.ts#L342


    } catch (e: any) {
        debug("Error to read the file: ", e);
        if (e?.path !== "") {
            yield* putTyped(toastActions.openRequest.build(ToastType.Error, __("message.notifications.annotationImportFailed"), readerPublicationIdentifier, winId));
        }
        return;
    }

    debug("Annotations importer success and exit");
    yield* spawnPublicationAnalyticsEvent(publicationAnalyticsEvents.importAnnotations, analyticsParams);
    yield* putTyped(toastActions.openRequest.build(ToastType.Success, __("message.annotations.success"), readerPublicationIdentifier, winId));
    return;
}

// A retry can reach main before its reader receives another window's deletion.
const removedByReader = new Map<string, Map<string, number>>();

function* saveAnnotation(action: readerActions.note.saveAnnotation.TAction & WithSender) {
    const { note, attemptId, retry } = action.payload;
    const { publicationIdentifier } = action.destination;
    const { sender } = action;
    if (sender?.type !== SenderType.Renderer || !sender.identifier || sender.reader_pubId !== publicationIdentifier) return;

    let result: AnnotationSaveResult = { outcome: "unconfirmed" };
    try {
        if (retry && removedByReader.get(sender.identifier)?.get(note.uuid) === note.created) {
            result = { outcome: "conflict" };
            return;
        }
        result = yield* callTyped(sqliteSaveAnnotation, publicationIdentifier, note, retry);
        if ("note" in result) {
            yield* putTyped(readerActions.note.addUpdate.committed(publicationIdentifier, result.note));
        }
    } finally {
        yield* putTyped(readerActions.note.insertResult.build(sender.identifier, { uuid: note.uuid, attemptId, ...result }));
    }
}

export function saga() {
    return allTyped([
        takeSpawnLatest(
            annotationActions.importAnnotationSet.ID,
            importAnnotationSet,
            (e) => error(filename_, e),
        ),
        takeSpawnLeading(
            publicationActionsFromMainAction.deletePublication.ID,
            function* (action: publicationActionsFromMainAction.deletePublication.TAction): SagaGenerator<void> {
                debug("RECEIVE PUBLICATION DELETE ACTION");
                debug(action);
                const ok = yield* callTyped(() => sqliteTableNoteDeleteWherePubId(action.payload.publicationIdentifier));
                debug(ok);
                // const notes: INoteState[] = yield* callTyped(() => sqliteTableSelectAllNotesWherePubId(action.payload.publicationIdentifier));
                // if (notes?.length) {
                //     for (const note of notes) {
                //         yield* callTyped(() => sqliteTableNoteDelete(note.uuid));
                //     }
                // }
            },
            (e) => error(filename_, e),
        ),
        takeSpawnEvery(
            readerActions.note.saveAnnotation.ID,
            saveAnnotation,
            (e) => error(filename_, e),
        ),
        takeSpawnLeading(
            readerActions.note.addUpdate.ID,
            function* (action: readerActions.note.addUpdate.TAction & Partial<WithSender>): SagaGenerator<void> {
                debug("RECEIVE ADD/UPDATE ACTION");
                debug(action);

                const payload = action.payload;
                if (payload.committed) return;
                const pubId = action.destination.publicationIdentifier;
                const { previousNote, newNote } = payload;

                if (!previousNote) {
                    debug("NO PreviousNote ==> INSERT new note");
                    const origin = action.sender?.type === SenderType.Renderer && newNote.locatorExtended?.selectionInfo ?
                        action.sender.identifier : undefined;
                    let inserted = false;
                    try {
                        inserted = yield* callTyped(() => sqliteTableNoteInsert(pubId, [newNote], { requireNew: !!origin }));
                    } finally {
                        if (origin) {
                            yield* putTyped(readerActions.note.insertResult.build(origin, {
                                uuid: newNote.uuid, outcome: inserted ? "inserted" : "failed",
                            }));
                        }
                    }
                } else {
                    debug("PreviousNote ==> UPDATE new note");
                    yield* callTyped(() => sqliteTableNoteUpdate(newNote));
                }
            },
            (e) => error(filename_, e),
        ),
        takeSpawnEvery(
            winActions.session.unregisterReader.ID,
            (action: winActions.session.unregisterReader.TAction) => removedByReader.delete(action.payload.windowIdentifier),
            (e) => error(filename_, e),
        ),
        takeSpawnLeading(
            readerActions.note.remove.ID,
            function* (action: readerActions.note.remove.TAction & Partial<WithSender>): SagaGenerator<void> {
                debug("RECEIVE REMOVE ACTION");
                debug(action);

                const payload = action.payload;
                const { note } = payload;

                const deleted = yield* callTyped(() => sqliteTableNoteDelete(note.uuid));
                const pubId = action.sender?.reader_pubId;
                if (!deleted || note.group !== "annotation" || !pubId) return;
                const readers = yield* selectTyped((state: RootState) => state.win.session.reader);
                for (const reader of Object.values(readers)) {
                    if (reader?.publicationIdentifier !== pubId) continue;
                    const removed = removedByReader.get(reader.identifier) ?? new Map<string, number>();
                    removed.set(note.uuid, note.created);
                    removedByReader.set(reader.identifier, removed);
                }
            },
            (e) => error(filename_, e),
        ),
    ]);
}
