// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { app, dialog, ipcMain, shell } from "electron";
import { keyboardActions, versionUpdateActions } from "readium-desktop/common/redux/actions";
import { settingsGoogleAnalyticsTelemetryIsEnabled } from "readium-desktop/common/redux/states/settings";
import { logMeasurementProtocol } from "readium-desktop/main/analytics/measurementProtocol";
import { startMeasurementProtocolQueue } from "readium-desktop/main/analytics/measurementProtocolQueue";
import { keyboardShortcuts } from "readium-desktop/main/keyboard";
// eslint-disable-next-line local-rules/typed-redux-saga-use-typed-effects
import { _APP_NAME, _APP_VERSION, _PACK_NAME } from "readium-desktop/preprocessor-directives";
import { channel } from "redux-saga";
// eslint-disable-next-line local-rules/typed-redux-saga-use-typed-effects
import { all, call, put, take } from "redux-saga/effects";
import { call as callTyped, delay as delayTyped, select as selectTyped, spawn as spawnTyped } from "typed-redux-saga/macro";
import { RootState } from "../states";
// import { THttpGetCallback } from "readium-desktop/common/utils/http";
// import { Headers } from "node-fetch";
import { httpGet } from "readium-desktop/main/network/http";
import { ContentType, parseContentType } from "readium-desktop/utils/contentType";
import * as semver from "semver";
import { appActions, winActions } from "../actions";
import * as analyticsIpc from "./analyticsIpc";
import * as api from "./api";
import * as appSaga from "./app";
import * as auth from "./auth";
import * as catalog from "./catalog";
import * as customization from "./customization";
import * as events from "./event";
import * as i18n from "./i18n";
import * as ipc from "./ipc";
import * as keyboard from "./keyboard";
import * as lcp from "./lcp";
import * as annotation from "./note";
import * as persist from "./persist";
import * as lcpSharedWorkstationCleanup from "./publication/lcpSharedWorkstationCleanup";
import * as reader from "./reader";
import * as streamer from "./streamer";
import * as telemetry from "./telemetry";
import * as ttsLookAheadIpc from "./ttsLookAheadIpc";
import * as win from "./win";

import { getTranslator } from "readium-desktop/common/services/translator";
import isURL from "readium-desktop/common/utils/isURL";
import { error } from "readium-desktop/main/tools/error";
import { sagaCustomizationProfileProvisioning } from "./customization";
import { publicationIntegrityChecker } from "./publication/checker";

// Logger
const filename_ = "readium-desktop:main:saga:app";
const debug = debug_(filename_);

const capitalizedAppName = _APP_NAME.charAt(0).toUpperCase() + _APP_NAME.substring(1);

export function* rootSaga() {

    // main entry point
    yield take(appActions.initRequest.ID);

    yield i18n.saga();
    // yield spawnLeading(i18n.watchers, (e) => error("main:rootSaga:i18n", e));

    try {
        yield all([

            // wait for the app.whenReady()
            call(appSaga.init),
            call(keyboardShortcuts.init),
            call(sagaCustomizationProfileProvisioning),
        ]);

    } catch (e) {
        const code = 1;
        try {
            dialog.showErrorBox("Application init Error", `main rootSaga: ${e}\n\nEXIT CODE ${code}`);
        } catch {
            // ignore
        }

        debug("CRITICAL ERROR => EXIT");
        debug(e);

        app.exit(code);
    }

    // Integrity checker for publications between FS and DB
    yield* spawnTyped(function* () {
        try {
            yield* delayTyped(1000 * 10); // wait 10 seconds before starting the checker
            yield* callTyped(publicationIntegrityChecker);
        } catch (e) {
            error(filename_, e);
        }
    });

    // customization profile acquire, provisioned and activate
    yield customization.saga();

    // watch all electon exit event
    yield appSaga.exit();

    yield api.saga();
    // yield spawnLeading(api.watchers, (e) => error("main:rootSaga:api", e));

    yield streamer.saga();
    // yield spawnLeading(streamer.watchers, (e) => error("main:rootSaga:streamer", e));

    yield keyboard.saga();
    // yield spawnLeading(keyboard.watchers, (e) => error("main:rootSaga:keyboard", e));

    yield win.reader.saga();
    // yield spawnLeading(win.reader.watchers, (e) => error("main:rootSaga:win:reader", e));

    yield win.library.saga();
    // yield spawnLeading(win.library.watchers, (e) => error("main:rootSaga:win:library", e));

    yield win.session.reader.saga();
    // yield spawnLeading(win.session.library.watchers, (e) => error("main:rootSaga:win:session:library", e));

    yield win.session.library.saga();
    // yield spawnLeading(win.session.reader.watchers, (e) => error("main:rootSaga:win:session:reader", e));

    yield ipc.saga();
    // yield spawnLeading(ipc.watchers, (e) => error("main:rootSaga:ipc", e));

    yield analyticsIpc.saga();
    yield ttsLookAheadIpc.saga(ipcMain);

    try {
        yield* callTyped(startMeasurementProtocolQueue);
    } catch (e) {
        error(filename_ + ":measurementProtocolQueue", e);
    }

    yield reader.saga();
    // yield spawnLeading(reader.watchers, (e) => error("main:rootSaga:reader", e));

    // halt entry point
    yield persist.saga();
    // yield spawnLeading(persist.watchers, (e) => error("main:rootSaga:persist", e));

    // OPDS authentication flow
    yield auth.saga();

    // LCP saga
    yield lcp.saga();

    // Shared workstation LCP cleanup saga
    yield lcpSharedWorkstationCleanup.saga();

    // Annotation saga
    yield annotation.saga();

    // get/set catalog in library win
    yield catalog.saga();

    // creator initialization for Win32
    // OS.userInfo seems to works fine on windows
    // yield spawn(function* () {

    //     const creator = yield* selectTyped((_state: ICommonRootState) => _state.creator);
    //     if (creator?.name) {
    //         return ;
    //     }

    //     try {
    //         const username = yield* callTyped(() => creatorInitGetUsernameFromWin32Promise());
    //         if (username) {
    //             debug("Creator Username in Win32 plafform, username found with powershell [", username, "]");
    //             yield put(creatorActions.set.build(username, creator.type));
    //         }
    //     } catch (e) {
    //         debug("ERROR: Creator Username in Win32 platform, cannot get the username with powershell !! :", e);
    //     }
    // });

    // rehydrate shorcuts in redux
    yield put(keyboardActions.setShortcuts.build(keyboardShortcuts.getAll(), false));
    const disableKeyboardShortcutsTooltips = yield* selectTyped((state: RootState) => state.settings.disableKeyboardShortcutsTooltips);
    yield put(keyboardActions.disableKeyboardShortcutsTooltips.build(!!disableKeyboardShortcutsTooltips));

    // Listen for the library's renderer handshake before opening the window.
    const profileRequests = channel<string>();
    yield* spawnTyped(events.watchProfileImports, profileRequests);
    yield put(winActions.library.openRequest.build());

    // spawn telemetry after library window ready and initialized
    // but with the hydrated reduxState version before his update from the appActions.initSuccess action with _APP_VERSION
    const versionFromHydratedGlobalState = yield* selectTyped((state: RootState) => state.version);

    // app initialized
    yield put(appActions.initSuccess.build());

    // wait library window fully opened before to throw events
    yield take(winActions.library.openSucess.ID);

    // open reader from CLI or open-file event on MACOS
    yield events.saga(profileRequests);

    // spawn appVersion update checker in background
    if (!process.windowsStore && _APP_NAME === "Thorium" && _PACK_NAME === "EDRLab.ThoriumReader") {
        yield* spawnTyped(checkAppVersionUpdate);
    }

    // spawn telemetry in background
    const analyticsClientId = yield* selectTyped((state: RootState) => state.analytics.clientId);
    const analyticsLocale = yield* selectTyped((state: RootState) => state.i18n.locale);
    const googleAnalyticsTelemetryEnabled = yield* selectTyped((state: RootState) =>
        settingsGoogleAnalyticsTelemetryIsEnabled(state.settings));

    yield* spawnTyped(function* () {
        try {
            yield* callTyped(() => logMeasurementProtocol("app_start", undefined, {
                clientId: analyticsClientId,
                locale: analyticsLocale,
                disabled: !googleAnalyticsTelemetryEnabled,
            }));
        } catch (e) {
            error(filename_ + ":app_start", e);
        }
    });

    if (!versionFromHydratedGlobalState) {
        yield* spawnTyped(function* () {
            try {
                yield* callTyped(() => logMeasurementProtocol("app_first_open", undefined, {
                    clientId: analyticsClientId,
                    locale: analyticsLocale,
                    disabled: !googleAnalyticsTelemetryEnabled,
                }));
            } catch (e) {
                error(filename_ + ":app_first_open", e);
            }
        });
    }

    // Send the app_version_updated event whenever the persisted version differs from the current
    // application version, whether it is an upgrade, a downgrade, or a dev build switch.
    if (
        versionFromHydratedGlobalState &&
        versionFromHydratedGlobalState !== _APP_VERSION
    ) {
        yield* spawnTyped(function* () {
            try {
                yield* callTyped(() => logMeasurementProtocol("app_version_updated", {
                    previous_version: versionFromHydratedGlobalState,
                    current_version: _APP_VERSION,
                }, {
                    clientId: analyticsClientId,
                    locale: analyticsLocale,
                    disabled: !googleAnalyticsTelemetryEnabled,
                }));
            } catch (e) {
                error(filename_ + ":app_version_updated", e);
            }
        });
    }

    yield* spawnTyped(telemetry.collectSaveAndSend, versionFromHydratedGlobalState);
}

function* checkAppVersionUpdate() {
    const BRANCH = "master";
    const JSON_URL = `https://raw.githubusercontent.com/edrlab/thorium-reader/${BRANCH}/latest.json`;
    // Correct HTTP header content-type, but reliance on GitHack servers:
    // const JSON_URL = `https://raw.githack.com/edrlab/thorium-reader/${BRANCH}/latest.json`;
    try {
        let version = __TH__IS_DEV__ ? yield* selectTyped((state: RootState) => state.version) : null;
        // src/common/redux/reducers/version.ts
        // version is null (initial state) or current _APP_VERSION (package.json version)
        // telemetry.collectSaveAndSend (prev_version handling) is called before appActions.initSuccess, and finally this checkAppVersionUpdate Saga is called after appActions.initSuccess
        if (__TH__IS_DEV__ && _APP_VERSION !== version) {
            // at that point, this should never happen (see Saga order described in comment above)
            debug("VERSION MISMATCH (checkAppVersionUpdate): ", _APP_VERSION, " !== ", version);
        }
        if (!version) {
            // at that point, this should never happen (see Saga order described in comment above)
            version = _APP_VERSION;
        }

        // yield* call from "typed-redux-saga/macro"
        // yield call from "redux-saga/effects"
        const json = yield* callTyped(async (url: string) => {

            // const headers = new Headers();
            // headers.append("user-agent", "thorium-desktop");
            // headers.append("accept-language", `${locale},en-US;q=0.7,en;q=0.5`);

            // isURL() excludes the file: and data: URL protocols; the compile-time TLD policy decides whether localhost / non-TLD hosts are accepted (note that ftp: is accepted)
            if (!url || !isURL(url)) {
                debug("isURL() NOK", url);
                return undefined;
            }
            const res = await httpGet(url,
                // { headers },
            );
            const ct = parseContentType(res.contentType);
            if (res.isSuccess) {
                if (ct === ContentType.Json) {
                    return await res.response.json();
                } else if (ct === ContentType.TextPlain) {
                    try {
                        return JSON.parse(await res.response.text());
                    } catch (e) {
                        debug(e);
                    }
                }
            }
            return undefined;
        }, JSON_URL);

        // Uncomment below to test cases:
        // json = {
        //     id: "io.github.edrlab.thorium",
        //     version: "3.0.0",
        //     url: "https://github.com/edrlab/thorium-reader",
        // };
        // json.version = "2.4.0";
        // json.version = "3.0.0-alpha.1";
        // json.version = "3.0.0-alpha.2";
        // json.version = "3.0.0-beta.1";
        // json.version = "3.0.0";
        // throw new Error("TESTING...");

        if (json) {
            debug(json);
            try {
                const date = Date.parse(json.date);
                debug((new Date(date)).toUTCString());
                debug((new Date(date)).toString());
            } catch (e) {
                debug(e);
            }
            if (json.id === "io.github.edrlab.thorium" && json.version && json.url) {

                if (semver.gt(json.version, version)) {

                    yield put(versionUpdateActions.notify.build(json.version, json.url));

                    if (__TH__IS_DEV__) {
                        yield call(async () => {

                            const translate = getTranslator().translate;
                            const res = await dialog.showMessageBox(// browserWindow,
                                {
                                type: "question",
                                buttons: [
                                    translate("app.session.exit.askBox.button.yes"),
                                    translate("app.session.exit.askBox.button.no"),
                                ],
                                defaultId: 0,
                                cancelId: 1,
                                title: translate("app.update.title", { appName: capitalizedAppName }),
                                message: `${translate("app.update.title", { appName: capitalizedAppName })} ${translate("app.update.message")}`,
                                detail: `v${version} >> v${json.version}`,
                                noLink: true,
                                normalizeAccessKeys: false,
                            });
                            if (res.response === 0) {
                                if (json.url && /^https?:\/\//.test(json.url)) { // ignores file: mailto: data: thoriumhttps: httpsr2: thorium: opds: etc.
                                    try {
                                        await shell.openExternal(json.url);
                                    } catch (err) {
                                        debug(err);
                                    }
                                }
                            }
                        });
                    }
                }
            }
        }
    } catch (err) {
        debug(err);
    }
}
