// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import {
    annotationActions,
    apiActions, authActions, catalogActions,
    creatorActions,
    customizationActions,
    downloadActions, i18nActions, keyboardActions, lcpActions,
    noteExport,
    opdsActions,
    publicationActions,
    readerActions,
    screenReaderActions,
    sessionActions,
    settingsActions,
    themeActions,
    whatsNewActions,
    winCommonActions,
} from "readium-desktop/common/redux/actions";
import { syncFactory } from "readium-desktop/renderer/common/redux/middleware/syncFactory";

// Actions that can be synchronized
const SYNCHRONIZABLE_ACTIONS: string[] = [

    apiActions.request.ID,

    authActions.wipeData.ID,
    authActions.submit.ID,
    authActions.externalRequest.ID,

    readerActions.openRequest.ID,
    readerActions.closeRequest.ID,
    // readerActions.saveBookmarkRequest.ID,
    // readerActions.fullScreenRequest.ID,

    i18nActions.setLocale.ID,

    keyboardActions.setShortcuts.ID,
    keyboardActions.showShortcuts.ID,
    keyboardActions.reloadShortcuts.ID,
    keyboardActions.disableKeyboardShortcutsTooltips.ID,

    downloadActions.abort.ID,

    // sessionActions.enable.ID,

    lcpActions.renewPublicationLicense.ID,
    lcpActions.returnPublication.ID,
    lcpActions.unlockPublicationWithPassphrase.ID,

    catalogActions.getCatalog.ID, // request to get catalog view

    readerActions.disableRTLFlip.ID,

    readerActions.configSetDefault.ID, // readerConfig

    publicationActions.readingFinished.ID,
    publicationActions.openFolder.ID,
    themeActions.setTheme.ID,

    // readerActions.bookmark.pop.ID,
    // readerActions.bookmark.push.ID,
    // readerActions.bookmark.update.ID,

    whatsNewActions.setWhatsNew.ID,

    sessionActions.save.ID,
    screenReaderActions.save.ID,

    annotationActions.importAnnotationSet.ID,
    annotationActions.importConfirmOrAbort.ID,

    creatorActions.set.ID,

    settingsActions.disableGoogleAnalyticsTelemetry.ID,
    settingsActions.disableHttpProxy.ID,
    settingsActions.disableKeyboardShortcutsTooltips.ID,
    settingsActions.enableAPIAPP.ID,
    settingsActions.keepLibraryWindowInBackgroundOnReaderClose.ID,
    settingsActions.keepLibraryWindowInBackgroundOnReaderOpen.ID,
    settingsActions.minimizeLibraryToTray.ID,
    settingsActions.oneReaderWindowPerPublication.ID,
    settingsActions.libraryView.ID,
    settingsActions.lcpAutoDeleteExpiredPublications.ID,
    settingsActions.lcpAutoDeleteExpiredPublicationsForced.ID,

    noteExport.overrideHTMLTemplate.ID,

    customizationActions.requestActivation.ID,
    customizationActions.checkUpdate.ID,
    customizationActions.acquire.ID,
    customizationActions.lock.ID,
    customizationActions.addHistory.ID,
    customizationActions.triggerOpdsAuth.ID,
    customizationActions.deleteProfile.ID,

    authActions.logout.ID,

    opdsActions.refresh.ID,

    winCommonActions.initSuccess.ID,

    catalogActions.setUserDirectory.ID,
    catalogActions.openDefaultDirectory.ID,
    catalogActions.openUserDirectory.ID,
];

export const reduxSyncMiddleware = syncFactory(SYNCHRONIZABLE_ACTIONS);
