// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import {
    annotationActions,
    apiActions, creatorActions, customizationActions, i18nActions, keyboardActions, lcpActions, noteExport, publicationActions, readerActions,
    themeActions,
    winCommonActions,
} from "readium-desktop/common/redux/actions";
import { syncFactory } from "readium-desktop/renderer/common/redux/middleware/syncFactory";
import type { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import type { Middleware } from "redux";

// Actions that can be synchronized
const SYNCHRONIZABLE_ACTIONS: string[] = [

    apiActions.request.ID,

    readerActions.clipboardCopy.ID,
    readerActions.openRequest.ID,
    readerActions.closeRequest.ID,
    readerActions.configSetDefault.ID,  // readerConfig
    // readerActions.saveBookmarkRequest.ID,
    readerActions.fullScreenRequest.ID,

    i18nActions.setLocale.ID,

    keyboardActions.setShortcuts.ID,
    keyboardActions.showShortcuts.ID,
    keyboardActions.reloadShortcuts.ID,
    keyboardActions.disableKeyboardShortcutsTooltips.ID,

    // sessionActions.enable.ID,

    lcpActions.renewPublicationLicense.ID,
    lcpActions.returnPublication.ID,
    lcpActions.unlockPublicationWithPassphrase.ID,

    themeActions.setTheme.ID,
    // readerActions.disableRTLFlip.ID,

    publicationActions.readingFinished.ID,

    // needed to forward event to other reader windows, already synchronised with persistence readerActions.setReduxState
    // readerActions.bookmark.pop.ID,
    // readerActions.bookmark.push.ID,
    // readerActions.bookmark.update.ID,

    // needed to forward event to other reader windows, already synchronised with persistence readerActions.setReduxState
    // readerActions.annotation.pop.ID,
    // readerActions.annotation.push.ID,
    // readerActions.annotation.update.ID,

    // needed to forward event to other reader windows, already synchronised with persistence readerActions.setReduxState
    readerActions.note.addUpdate.ID,
    readerActions.note.saveAnnotation.ID,
    readerActions.note.remove.ID,

    annotationActions.importAnnotationSet.ID,
    annotationActions.importConfirmOrAbort.ID,

    creatorActions.set.ID,

    noteExport.overrideHTMLTemplate.ID,

    readerActions.print.ID,

    customizationActions.provisioning.ID,
    customizationActions.acquire.ID,
    customizationActions.lock.ID,
    customizationActions.addHistory.ID,

    readerActions.setLocator.ID,
    readerActions.setConfig.ID,
    readerActions.disableRTLFlip.ID,
    readerActions.divina.setReadingMode.ID,
    readerActions.allowCustom.ID,
    readerActions.bookmarkTotalCount.ID,
    readerActions.pdfConfig.ID,

    winCommonActions.initSuccess.ID,
];

const sync = syncFactory(SYNCHRONIZABLE_ACTIONS);
export const reduxSyncMiddleware: Middleware<{}, IReaderRootState> = store => next => {
    const forward = sync(store)(next);
    return action => {
        // A retry can rediscover a commit already delivered to this window.
        // Drop it before the note, tag, count and highlight handlers see it.
        const update = action as readerActions.note.addUpdate.TAction;
        if (update.type === readerActions.note.addUpdate.ID && update.payload.committed &&
            store.getState().reader.note.some(note => note.uuid === update.payload.newNote.uuid)) return action;
        return forward(action);
    };
};
