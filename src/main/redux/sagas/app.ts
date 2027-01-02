// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { app, ipcMain } from "electron";
import { takeSpawnEveryChannel } from "readium-desktop/common/redux/sagas/takeSpawnEvery";
import { closeProcessLock, diMainGet, getLibraryWindowFromDi, getAllReaderWindowFromDi } from "readium-desktop/main/di";
import { getOpdsNewCatalogsStringUrlChannel } from "readium-desktop/main/event";
import {
    absorbDBToJson as absorbDBToJsonCookieJar, fetchCookieJarPersistence,
} from "readium-desktop/main/network/fetch";
import { absorbDBToJson as absorbDBToJsonOpdsAuth, flushPendingAuthenticationTokens } from "readium-desktop/main/network/http";
import { needToPersistFinalState } from "readium-desktop/main/redux/sagas/persist";
import {
    flushMeasurementProtocolQueue,
    stopMeasurementProtocolQueue,
} from "readium-desktop/main/analytics/measurementProtocolQueue";
import { flushActiveWindowFocus } from "readium-desktop/main/analytics/windowFocus";
import { error } from "readium-desktop/main/tools/error";
import { _APP_NAME } from "readium-desktop/preprocessor-directives";
import { tryCatch } from "readium-desktop/utils/tryCatch";
// eslint-disable-next-line local-rules/typed-redux-saga-use-typed-effects
import { all, call, race, spawn, take } from "redux-saga/effects";
import { call as callTyped, delay as delayTyped, put as putTyped, race as raceTyped, select as selectTyped } from "typed-redux-saga/macro";

// import { clearSessions } from "@r2-navigator-js/electron/main/sessions";
import { clearSessions } from "readium-desktop/main/sessions";

import { appActions, streamerActions } from "../actions";
import {
    getBeforeQuitEventChannel, getQuitEventChannel, getShutdownEventChannel,
    getWindowAllClosedEventChannel,
} from "./getEventChannel";
import { availableLanguages } from "readium-desktop/common/services/translator";
import { i18nActions } from "readium-desktop/common/redux/actions";
import { URL_PROTOCOL_APP_HANDLER_OPDS, URL_PROTOCOL_APP_HANDLER_THORIUM, URL_PROTOCOL_APP_HANDLER_THORIUM_READER, URL_PROTOCOL_APP_HANDLER_THORIUM_READER_DESKTOP } from "readium-desktop/common/streamerProtocol";
import { PersistRootState, RootState } from "../states";

// Logger
const filename_ = "readium-desktop:main:saga:app";
const debug = debug_(filename_);
const MEASUREMENT_PROTOCOL_SHUTDOWN_FLUSH_TIMEOUT_MS = 5000;
const SHUTDOWN_FORCE_QUIT_TIMEOUT_MS = 60_000;
// Leave the rest of the force-quit budget for the shutdown writes, which can
// take up to 45s before falling back to legacy encryption.
const SHUTDOWN_FLUSH_READ_TIMEOUT_MS = 15_000;

export function* init() {

    app.setAppUserModelId("io.github.edrlab.thorium");

    // https://www.electronjs.org/fr/docs/latest/api/app#appsetasdefaultprotocolclientprotocol-path-args
    // https://www.electron.build/generated/platformspecificbuildoptions
    // Define custom protocol handler. Deep linking works on packaged versions of the application!

    if (__TH__IS_DEV__) {
        const electronPath = process.execPath;
        const appPath = app.getAppPath();
        debug("io.github.edrlab.thorium", electronPath, appPath);

        if (!app.isDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_OPDS, electronPath, [appPath])) {
            app.setAsDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_OPDS, electronPath, [appPath]);
        }

        if (!app.isDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM, electronPath, [appPath])) {
            app.setAsDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM, electronPath, [appPath]);
        }
        if (!app.isDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM_READER, electronPath, [appPath])) {
            app.setAsDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM_READER, electronPath, [appPath]);
        }
        if (!app.isDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM_READER_DESKTOP, electronPath, [appPath])) {
            app.setAsDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM_READER_DESKTOP, electronPath, [appPath]);
        }
    } else {
        if (!app.isDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_OPDS)) {
            app.setAsDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_OPDS);
        }

        if (!app.isDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM)) {
            app.setAsDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM);
        }
        if (!app.isDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM_READER)) {
            app.setAsDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM_READER);
        }
        if (!app.isDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM_READER_DESKTOP)) {
            app.setAsDefaultProtocolClient(URL_PROTOCOL_APP_HANDLER_THORIUM_READER_DESKTOP);
        }
    }

    // moved to saga/persist.ts
    // app.on("window-all-closed", async () => {
    //     // At the moment, there are no menu items to revive / re-open windows,
    //     // so let's terminate the app on MacOS too.
    //     // if (process.platform !== "darwin") {
    //     //     app.quit();
    //     // }

    //     setTimeout(() => app.exit(0), 2000);
    // });

    app.on("accessibility-support-changed", (_e, accessibilitySupportEnabled) => {
        const accessibilitySupportFeatureScreenReader = app.getAccessibilitySupportFeatures().includes("screenReader");
        console.log("app.on - accessibility-support-changed: ", accessibilitySupportEnabled, accessibilitySupportFeatureScreenReader);
        if (app.accessibilitySupportEnabled !== accessibilitySupportEnabled) { // .isAccessibilitySupportEnabled()
            console.log("!!?? app.accessibilitySupportEnabled !== app.on - accessibility-support-changed");
        }
        const browserWindows = [];
        try {
            const libraryWin = getLibraryWindowFromDi();
            if (libraryWin && !libraryWin.isDestroyed() && !libraryWin.webContents.isDestroyed()) {
                browserWindows.push(libraryWin);
            }
        } catch (e) {
            debug("getLibraryWindowFromDi ERROR?", e);
        }
        try {
            const readerWins = getAllReaderWindowFromDi();
            if (readerWins?.length) {
                for (const readerWin of readerWins) {
                    if (readerWin && !readerWin.isDestroyed() && !readerWin.webContents.isDestroyed()) {
                        browserWindows.push(readerWin);
                    }
                }
            }
        } catch (e) {
            debug("getAllReaderWindowFromDi ERROR?", e);
        }
        browserWindows.forEach((win) => {
            if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
                const store = diMainGet("store");
                const screenReaderActivated = store.getState().screenReader.activate;
                console.log("webContents.send - accessibility-support-changed: ", accessibilitySupportEnabled, accessibilitySupportFeatureScreenReader, screenReaderActivated, win.id);
                try {
                    win.webContents.send("accessibility-support-changed", accessibilitySupportEnabled && accessibilitySupportFeatureScreenReader && screenReaderActivated);
                    win.webContents.send("accessibility-support-changed-raw", accessibilitySupportEnabled && accessibilitySupportFeatureScreenReader);
                } catch (e) {
                    debug("webContents.send - accessibility-support-changed ERROR?", e);
                }
            }
        });
    });
    // note that "@r2-navigator-js/electron/main/browser-window-tracker"
    // uses "accessibility-support-changed" instead of "accessibility-support-query",
    // so there is no duplicate event handler.
    ipcMain.on("accessibility-support-query", (e) => {
        const accessibilitySupportEnabled = app.accessibilitySupportEnabled; // .isAccessibilitySupportEnabled()
        const accessibilitySupportFeatureScreenReader = app.getAccessibilitySupportFeatures().includes("screenReader");
        const store = diMainGet("store");
        const screenReaderActivated = store.getState().screenReader.activate;
        console.log("ipcMain.on - accessibility-support-query, sender.send - accessibility-support-changed: ", accessibilitySupportEnabled, accessibilitySupportFeatureScreenReader, screenReaderActivated);
        const v = accessibilitySupportEnabled && accessibilitySupportFeatureScreenReader && screenReaderActivated;
        e.sender.send("accessibility-support-changed", v);
        e.returnValue = v; // for .sendSync()
    });
    ipcMain.on("accessibility-support-query-raw", (e) => {
        const accessibilitySupportEnabled = app.accessibilitySupportEnabled; // .isAccessibilitySupportEnabled()
        const accessibilitySupportFeatureScreenReader = app.getAccessibilitySupportFeatures().includes("screenReader");
        console.log("ipcMain.on - accessibility-support-query-raw, sender.send - accessibility-support-changed: ", accessibilitySupportEnabled, accessibilitySupportFeatureScreenReader);
        const v = accessibilitySupportEnabled && accessibilitySupportFeatureScreenReader;
        e.sender.send("accessibility-support-changed-raw", v);
        e.returnValue = v; // for .sendSync()
    });

    yield call(() => app.whenReady());

    debug("Main app ready");

    if (__TH__IS_DEV__) {
        // https://github.com/MarshallOfSound/electron-devtools-installer
        // https://github.com/facebook/react/issues/25843
        // https://github.com/electron/electron/issues/36545
        // https://github.com/mondaychen/react/commit/f7d56173f1b751b0b7e2e47cc79a871887df5483

        // REACT_DEVELOPER_TOOLS ==> fmkadmapgofadopljbjfkapdkoienihi
        //     const PATH_TO_EXT = path.join(os.homedir(), "/Library/Application Support/Google/Chrome/Default/Extensions/fmkadmapgofadopljbjfkapdkoienihi/4.27.0_0")
        //     const PATH_TO_EXT = path.join(os.homedir(), "/Library/Application Support/EDRLab.ThoriumReader/extensions/fmkadmapgofadopljbjfkapdkoienihi")
        // app.whenReady().then(() => {
        //     require("electron").session.defaultSession.loadExtension(PATH_TO_EXT, { loadExtensionOptions: { allowFileAccess: true } });
        // });
        const {
            default: installExtension,
            REACT_DEVELOPER_TOOLS,
            REDUX_DEVTOOLS,
        // eslint-disable-next-line @typescript-eslint/no-var-requires,@typescript-eslint/no-require-imports
        } = require("electron-devtools-installer");

        [REACT_DEVELOPER_TOOLS, REDUX_DEVTOOLS].forEach((extension) => {
            installExtension(extension /*, { loadExtensionOptions: { allowFileAccess: true } } */)
            .then((ext: {name: string}) => debug("electron-devtools-installer OK (app init): ", ext.name))
            .catch((err: Error) => debug("electron-devtools-installer ERROR (app init): ", err));
        });
    }

    app.on("will-quit", () => {

        debug("#####");
        debug("will-quit");
        debug("#####");
    });

    yield call(() => {
        const deviceIdManager = diMainGet("device-id-manager");
        return deviceIdManager.absorbDBToJson();
    });

    yield call(() => tryCatch(() => {
        const lcpManager = diMainGet("lcp-manager");
        return lcpManager.absorbDBToJson();
    }, filename_, "LCP absorbDBToJson failed"));

    yield call(() => tryCatch(() => absorbDBToJsonCookieJar(), filename_, "Cookie jar absorbDBToJson failed"));

    yield call(() => tryCatch(() => absorbDBToJsonOpdsAuth(), filename_, "OPDS authentication absorbDBToJson failed"));

    const envName = "THORIUM_OPDS_CATALOGS_URL";
    debug("SEARCH FROM ENV=", envName);
    try {

        const opdsCatalogsChan = getOpdsNewCatalogsStringUrlChannel();
        const catalogsUrl = process.env[envName];

        debug("CATALOGS URL FROM ENV FOUND =>", catalogsUrl);
        if (catalogsUrl) {
            const u = new URL(catalogsUrl);
            if (u)
                opdsCatalogsChan.put(catalogsUrl);
        }
    } catch (e) {

        //
        debug("CATALOGS URL FROM ENV NOT FOUND", e);
    }

    // i18n setLocale first initialization
    yield call(() => {
        const store = diMainGet("store");
        const locale = store.getState().i18n.locale as keyof typeof availableLanguages | "";
        if (locale !== "") {
            // Redux restores the chosen locale, but the main-process translator
            // starts fresh and must receive it on every launch.
            store.dispatch(i18nActions.setLocale.build(locale));
            return;
        }
        if (locale === "") {

            const isAnAvailableLanguage = (a: string): a is keyof typeof availableLanguages => a in availableLanguages;
            for (const bcp47 of app.getPreferredSystemLanguages()) {
                if (isAnAvailableLanguage(bcp47)) {
                    store.dispatch(i18nActions.setLocale.build(bcp47));
                    return;
                }
                const lang = bcp47.split("-")[0];
                if (isAnAvailableLanguage(lang)) {
                    store.dispatch(i18nActions.setLocale.build(lang));
                    return;
                }
            }

            store.dispatch(i18nActions.setLocale.build("en")); // default language
        }
    });
}

function* closeProcess(shouldExit: boolean) {

    closeProcessLock.lock();

    if (shouldExit) yield* putTyped({ type: appActions.SHUTDOWN });
    const reduxState = yield* selectTyped((store: RootState) => store);
    const shutdownFlushReadDeadline = Date.now() + SHUTDOWN_FLUSH_READ_TIMEOUT_MS;

    try {
        const [done] = yield* raceTyped([
            all([
                call(function*() {

                    try {
                        yield call(clearSessions);
                        debug("Success to clearSessions");
                    } catch (e) {
                        debug("ERROR to clearSessions", e);
                    }
                }),
                call(function*() {

                    try {
                        yield call(needToPersistFinalState, reduxState as Partial<PersistRootState>);
                        debug("Success to persistState");
                    } catch (e) {
                        debug("ERROR to persistState", e);
                    }

                    try {
                        yield call(() => diMainGet("publication-data").destroy());
                        debug("Success to destroy publication-data");
                    } catch (e) {
                        debug("ERROR to destroy publication-data", e);
                    }
                }),
                call(function*() {

                    try {
                        yield call(fetchCookieJarPersistence, shutdownFlushReadDeadline);
                        debug("Success to persist fetch cookieJar");
                    } catch (e) {
                        debug("ERROR to persist fetch cookieJar", e);
                    }
                }),
                call(function*() {

                    try {
                        yield call(flushPendingAuthenticationTokens, shutdownFlushReadDeadline);
                        debug("Success to persist OPDS authentication tokens");
                    } catch (e) {
                        debug("ERROR to persist OPDS authentication tokens", e);
                    }
                }),
                call(function*() {

                    try {
                        const lcpManager = diMainGet("lcp-manager");
                        yield call(() => lcpManager.flushPendingSecrets(shutdownFlushReadDeadline));
                        debug("Success to persist LCP secrets");
                    } catch (e) {
                        debug("ERROR to persist LCP secrets", e);
                    }
                }),
                call(function*() {

                    try {
                        const [flushResult] = yield* raceTyped([
                            callTyped(async () => {
                                await flushActiveWindowFocus();
                                return flushMeasurementProtocolQueue();
                            }),
                            delayTyped(MEASUREMENT_PROTOCOL_SHUTDOWN_FLUSH_TIMEOUT_MS),
                        ]);

                        if (flushResult) {
                            debug("Measurement Protocol queue shutdown flush result", flushResult);
                        } else {
                            debug("Measurement Protocol queue shutdown flush timed out");
                        }
                    } catch (e) {
                        debug("ERROR to flush Measurement Protocol queue", e);
                    } finally {
                        if (shouldExit) {
                            stopMeasurementProtocolQueue();
                        }
                    }
                }),
                call(function*() {

                    yield* putTyped(streamerActions.stopRequest.build());

                    const [success, failed] = yield race([
                        take(streamerActions.stopSuccess.ID),
                        take(streamerActions.stopError.ID),
                    ]);
                    if (success) {
                        debug("Success to stop streamer");
                    } else {
                        debug("ERROR to stop streamer", failed);
                    }
                }),
            ]),
            delayTyped(SHUTDOWN_FORCE_QUIT_TIMEOUT_MS), // 60 seconds timeout to force quit
        ]);

        if (!done) {
            debug("close process takes time to finish -> Force quit with 30s timeout");
        }
    } finally {

        closeProcessLock.release();
    }
}

export function exit() {
    return spawn(function*() {

        const beforeQuitEventChannel = getBeforeQuitEventChannel();
        const shutdownEventChannel = getShutdownEventChannel();
        const windowAllClosedEventChannel = getWindowAllClosedEventChannel();
        const quitEventChannel = getQuitEventChannel();
        let shouldExit = process.platform !== "darwin" || __TH__IS_DEV__;

        /*
        // events order :
        - before-quit
        - window-all-closed
        - quit
         */

        const exitNow = () => {

            debug("EXIT NOW");
            app.exit(0);
        };

        const closeLibWinAndExit = () => {

            // track ctrl-q/command-q
            shouldExit = true;

            const libraryWin = getLibraryWindowFromDi();
            if (process.platform === "darwin") {
                if (libraryWin.isDestroyed() || libraryWin.webContents.isDestroyed()) {
                    if (closeProcessLock.isLock) {
                        error(filename_, new Error(
                            `closing process not completed
                            ${_APP_NAME} tries to close properly, wait a few seconds`));
                    } else {
                        exitNow();
                    }
                    return ;
                }
            }

            if (libraryWin && !libraryWin.isDestroyed() && !libraryWin.webContents.isDestroyed()) {
                libraryWin.close();
            }
        };

        yield takeSpawnEveryChannel(
            beforeQuitEventChannel,
            (e: Electron.Event) => {

                debug("#####");
                debug("#####");
                debug("#####");

                debug("before-quit");

                debug("#####");
                debug("#####");
                debug("#####");

                e.preventDefault();

                closeLibWinAndExit();
            },
        );

        yield takeSpawnEveryChannel(
            shutdownEventChannel,
            (e: Electron.Event) => {

                debug("#####");
                debug("#####");
                debug("#####");

                debug("shutdown");

                debug("#####");
                debug("#####");
                debug("#####");

                e.preventDefault();

                closeLibWinAndExit();
            },
        );

        yield takeSpawnEveryChannel(
            windowAllClosedEventChannel,
            function*() {

                debug("#####");
                debug("#####");
                debug("#####");

                debug("window-all-closed");

                debug("#####");
                debug("#####");
                debug("#####");

                yield call(closeProcess, shouldExit);

                if (shouldExit) {
                    exitNow();
                }
            },
        );

        yield takeSpawnEveryChannel(
            quitEventChannel,
            function*() {

                debug("#####");
                debug("#####");
                debug("#####");

                debug("quit");

                debug("#####");
                debug("#####");
                debug("#####");
            },
        );
    });
}
