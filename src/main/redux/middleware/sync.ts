// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { app } from "electron";
import { syncIpc } from "readium-desktop/common/ipc";
import { ActionWithDestination, ActionWithReaderPublicationIdentifierDestination, ActionWithSender, SenderType } from "readium-desktop/common/models/sync";
import {
    annotationActions,
    apiActions, authActions, catalogActions,
    creatorActions,
    customizationActions,
    dialogActions, downloadActions, historyActions, i18nActions, keyboardActions, lcpActions,
    noteExport,
    opdsActions,
    publicationActions,
    readerActions,
    screenReaderActions,
    sessionActions,
    settingsActions,
    themeActions,
    toastActions, versionUpdateActions,
} from "readium-desktop/common/redux/actions";
import { ActionSerializer } from "readium-desktop/common/services/serializer";
import { getLibraryWindowFromDi, getReaderWindowFromDi } from "readium-desktop/main/di";
import { Dispatch, Middleware, MiddlewareAPI, UnknownAction } from "redux";

import { RootState } from "../states";
import { getToastDestination } from "./toastDestination";

const debug = debug_("readium-desktop:sync");

const canSendToWindow = (win: Electron.BrowserWindow) => !win.isDestroyed() &&
    !win.webContents?.isDestroyed() && !win.webContents?.isCrashed() && !win.webContents.mainFrame?.isDestroyed();

// Actions that can be synchronized
const SYNCHRONIZABLE_ACTIONS: string[] = [
    apiActions.result.ID,

    historyActions.refresh.ID,
    historyActions.pushFeed.ID,

    dialogActions.openRequest.ID,

    readerActions.fullScreenRequest.ID,

    lcpActions.userKeyCheckRequest.ID,

    i18nActions.setLocale.ID,

    keyboardActions.setShortcuts.ID,
    keyboardActions.showShortcuts.ID,
    keyboardActions.reloadShortcuts.ID,
    keyboardActions.disableKeyboardShortcutsTooltips.ID,

    toastActions.openRequest.ID,
    toastActions.closeRequest.ID,

    downloadActions.progress.ID,
    downloadActions.done.ID,

    // authActions.done.ID, // not used
    authActions.cancel.ID,
    authActions.submitted.ID,
    authActions.externalStatus.ID,

    // sessionActions.enable.ID,

    lcpActions.unlockPublicationWithPassphrase.ID,

    catalogActions.setCatalog.ID, // send new catalogView to library
    catalogActions.setTagView.ID,

    readerActions.disableRTLFlip.ID,

    readerActions.configSetDefault.ID, // readerConfig

    publicationActions.readingFinished.ID,
    themeActions.setTheme.ID,
    versionUpdateActions.notify.ID,

    // needed to broadcast events to all reader windows,
    readerActions.note.addUpdate.ID,
    readerActions.note.remove.ID,

    sessionActions.save.ID,
    screenReaderActions.save.ID,

    creatorActions.set.ID,

    settingsActions.disableGoogleAnalyticsTelemetry.ID,
    settingsActions.disableKeyboardShortcutsTooltips.ID,
    settingsActions.keepLibraryWindowInBackgroundOnReaderClose.ID,
    settingsActions.keepLibraryWindowInBackgroundOnReaderOpen.ID,
    settingsActions.minimizeLibraryToTray.ID,
    settingsActions.oneReaderWindowPerPublication.ID,
    settingsActions.libraryView.ID,
    settingsActions.lcpAutoDeleteExpiredPublications.ID,
    settingsActions.lcpAutoDeleteExpiredPublicationsForced.ID,

    annotationActions.importTriggerModal.ID,
    // annotationActions.importConfirmOrAbort.ID,

    readerActions.setTheLock.ID,
    readerActions.setOpdsProgression.ID,

    lcpActions.publicationFileLock.ID,

    noteExport.overrideHTMLTemplate.ID,

    readerActions.print.ID,

    customizationActions.activating.ID,
    customizationActions.updateStatus.ID,
    customizationActions.provisioning.ID,
    customizationActions.acquire.ID,
    customizationActions.lock.ID,
    customizationActions.addHistory.ID,

    opdsActions.refresh.ID,

    publicationActions.checker.ID,
    publicationActions.openFolder.ID,

    catalogActions.setUserDirectory.ID,
    catalogActions.openDefaultDirectory.ID,
    catalogActions.openUserDirectory.ID,
];

export const reduxSyncMiddleware: Middleware
    = (store: MiddlewareAPI<Dispatch<UnknownAction>, RootState>) =>
        (next: (action: unknown) => unknown) => // Dispatch<ActionWithSender>
            ((action: unknown) => { // ActionWithSender

                debug("### action type", (action as ActionWithSender).type);

                if (SYNCHRONIZABLE_ACTIONS.indexOf((action as ActionWithSender).type) === -1) {
                    // Do not send
                    return next(action);
                }

                const isProfileStatus = (action as ActionWithSender).type === customizationActions.updateStatus.ID;
                if ((isProfileStatus || (action as ActionWithSender).type === customizationActions.activating.ID) &&
                    (action as ActionWithSender).sender?.type === SenderType.Renderer) {
                    return action;
                }

                // A renderer may acknowledge an old activation after another import has taken the lock.
                if ((action as ActionWithSender).type === customizationActions.lock.ID) {
                    const lock = action as customizationActions.lock.TAction;
                    if (((action as ActionWithSender).sender?.type === SenderType.Renderer && !lock.payload.expectedActivation) ||
                        customizationActions.lock.isStaleRelease(store.getState().customization.lock, lock)) {
                        return action;
                    }
                }

                // Send this action to all the registered renderer processes

                // actually when a renderer process send an api action this middleware broadcast to all renderer
                // It should rather keep the action and don't broadcast an api request between front and back
                // this bug become a feature with a hack in publicationInfo in reader
                // thanks to this broadcast we can listen on publication tag and make a live refresh

                const browserWin: Map<string, Electron.BrowserWindow> = new Map();

                const libId = store.getState().win.session.library.identifier;
                if (libId) {
                    try {
                        const libWin = getLibraryWindowFromDi();
                        if (libWin && !libWin.isDestroyed() && !libWin.webContents.isDestroyed()) {
                            browserWin.set(libId, libWin);
                        }
                    } catch (_err) {
                        // ignore
                        // library window may be not initialized in first
                    }
                }

                const readers = store.getState().win.session.reader;
                for (const key in readers) {
                    if (!isProfileStatus && readers[key]) {
                        try {
                            const readerWin = getReaderWindowFromDi(readers[key].identifier);
                            if (readerWin && !readerWin.isDestroyed() && !readerWin.webContents.isDestroyed() &&
                                ((!((action as ActionWithReaderPublicationIdentifierDestination)?.destination?.publicationIdentifier)) ||
                                    (action as ActionWithReaderPublicationIdentifierDestination).destination.publicationIdentifier === readers[key].publicationIdentifier)) {
                                browserWin.set(readers[key].identifier, readerWin);
                            }
                        } catch (_err) {
                            // ignore
                            debug("ERROR: Can't found ther reader win from di: ", readers[key].identifier);
                        }
                    }
                }

                const isToast = (action as ActionWithSender).type === toastActions.openRequest.ID
                    || (action as ActionWithSender).type === toastActions.closeRequest.ID;
                const toastDestination = isToast ? getToastDestination(
                    action as toastActions.openRequest.TAction & Partial<ActionWithSender>,
                    libId,
                    Object.values(readers).filter((reader) => browserWin.has(reader.identifier)),
                ) : undefined;

                browserWin.forEach(
                    (win, id) => {
                        if (isToast && id !== toastDestination) {
                            return;
                        }

                        if (
                            !(
                                (action as ActionWithSender).sender?.type === SenderType.Renderer
                                && (action as ActionWithSender).sender?.identifier === id
                            )
                        ) {

                            if (!isToast && (action as ActionWithDestination)?.destination?.identifier && (action as ActionWithDestination)?.destination?.identifier !== id) {
                                // if the action has a reader destination, do not send to other browserWin Instance
                                return  ;
                            }

                            debug("send to", id);
                            const a = ActionSerializer.serialize(action as ActionWithSender);
                            // debug(a);
                            try {
                                if (canSendToWindow(win)) {
                                    win.webContents.send(syncIpc.CHANNEL, {
                                        type: syncIpc.EventType.MainAction,
                                        payload: {
                                            action: a,
                                        },
                                        sender: {
                                            type: SenderType.Main,
                                        },
                                    } as syncIpc.EventPayload);
                                }
                            } catch (error) {
                                debug("ERROR in SYNC ACTION", error);
                            }
                        }
                    });

                // for (const readerWindow of readerWindows) {
                //     // Notifies renderer process
                //     const winId = readerWindow.id;

                //     if (action.sender &&
                //         action.sender.type === SenderType.Renderer &&
                //         action.sender.identifier === identifier
                //     ) {
                //         // Do not send in loop an action already sent by this renderer process
                //         continue;
                //     }

                //     try {
                //         !appWindow.isDestroyed() && !appWindow.webContents.isDestroyed() && appWindow.browserWindow.webContents.send(syncIpc.CHANNEL, {
                //             type: syncIpc.EventType.MainAction,
                //             payload: {
                //                 action: actionSerializer.serialize(action),
                //             },
                //             sender: {
                //                 type: SenderType.Main,
                //             },
                //         } as syncIpc.EventPayload);
                //     } catch (error) {
                //         console.error("Windows does not exist", winId);
                //     }
                // }

                const previous = (action as ActionWithSender).type === screenReaderActions.save.ID
                    ? store.getState().screenReader.activate : undefined;
                const result = next(action);
                // Redux skips the sender, but its open table and all reader guests also need the effective setting.
                if (previous !== undefined && previous !== store.getState().screenReader.activate) {
                    // A reader may still be optimized after the OS silently drops the feature.
                    const active = store.getState().screenReader.activate && app.accessibilitySupportEnabled &&
                        app.getAccessibilitySupportFeatures().includes("screenReader");
                    browserWin.forEach((win) => {
                        try {
                            if (canSendToWindow(win)) win.webContents.send("accessibility-support-changed", active);
                        } catch (error) {
                            debug("Cannot update screen reader support", error);
                        }
                    });
                }
                return result;
            });
