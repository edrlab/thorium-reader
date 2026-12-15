// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END=

import debug_ from "debug";
import { forwardOpdsAuthenticationRedirect } from "readium-desktop/main/opdsAuthenticationRedirect";
import { getCatalogUrls } from "readium-desktop/main/catalogUrls";
import {
    OPDS_FEED_DEFAULT_COLOR,
    getOpdsFeedColor,
    getOpdsFeedIconUrl,
    isOpdsFeedColor,
    type TOpdsFeedColor,
} from "readium-desktop/common/models/opds";

import { customizationActions, historyActions, readerActions, toastActions, winCommonActions } from "readium-desktop/common/redux/actions";
import { SenderType } from "readium-desktop/common/models/sync";
import { winActions } from "../actions";
import type { RootState } from "../states";
import type { Channel } from "redux-saga";
import { IOpdsLinkView } from "readium-desktop/common/views/opds";
import { PublicationView } from "readium-desktop/common/views/publication";
import {
    getOpenUrlWithOpdsSchemeEventChannel, getOpenUrlWithThoriumSchemeEventChannel,
    getOpdsNewCatalogsStringUrlChannel,
    getOpenFileFromCliChannel, getOpenTitleFromCliChannel,
} from "readium-desktop/main/event";
// eslint-disable-next-line local-rules/typed-redux-saga-use-typed-effects
import { all, put, spawn } from "redux-saga/effects";
import {
    call as callTyped, delay as delayTyped, put as putTyped, race as raceTyped, select as selectTyped,
    take as takeTyped, takeMaybe as takeMaybeTyped,
} from "typed-redux-saga/macro";
import { browse } from "./api/browser/browse";
import { addFeed, downloadOpdsFeedIcon } from "./api/opds/feed";

import { importFromFs, importFromLink } from "./api/publication/import";
import { search } from "./api/publication/search";
import { appActivate } from "./win/library";
import { getAndStartCustomizationWellKnownFileWatchingEventChannel } from "./getEventChannel";
import { fileProvisionning, reconcileProfiles } from "./customization";
import { URL_HOST_CUSTOMPROFILE, URL_HOST_OPDS_AUTH, URL_DOMAIN_APP_HANDLER_THORIUM_READER, URL_PROTOCOL_APP_HANDLER_THORIUM, URL_PROTOCOL_APP_HANDLER_THORIUM_READER, URL_PROTOCOL_APP_HANDLER_THORIUM_READER_DESKTOP, URL_PROTOCOL_OPDS } from "readium-desktop/common/streamerProtocol";
import { EXT_THORIUM } from "readium-desktop/common/extension";
import { diMainGet } from "readium-desktop/main/di";
import { getTranslator } from "readium-desktop/common/services/translator";

import * as path from "node:path";
import * as fs from "node:fs";
import { customizationWellKnownFolder } from "readium-desktop/main/customization/provisioning";
import { FORCE_PROD_DB_IN_DEV, USER_DATA_FOLDER } from "readium-desktop/common/constant";
import { ToastType } from "readium-desktop/common/models/toast";
import { appendFileSyncWithRotation } from "readium-desktop/utils/log";
import { TCatalogAddAnalyticsOrigin } from "readium-desktop/common/analytics/catalog";

import { getLcpHashedPassphrase } from "readium-desktop/utils/lcp";

// Logger
const debug = debug_("readium-desktop:main:saga:event");

// TODO: check electron app.getPath('logs') instead
// same as main/cli/index
const folderPath = path.join(
    USER_DATA_FOLDER,
    !FORCE_PROD_DB_IN_DEV && (__TH__IS_DEV__ || __TH__IS_CI__) ? "app-logs-dev" : "app-logs",
);
const PROCESS_LOGS = "processLogs.txt";
const appLogs = path.join(
    folderPath,
    PROCESS_LOGS,
);

if (!fs.existsSync(folderPath)) {
    fs.mkdirSync(folderPath);
};

export function* watchProfileChanges() {
    while (true) {
        let scanning = false;
        const channel = getAndStartCustomizationWellKnownFileWatchingEventChannel(customizationWellKnownFolder, () => scanning);
        let sequence = 0;
        let replaced = false;
        try {
            while (true) {
                const change = yield* takeMaybeTyped(channel);
                // Only the most recent event is buffered during verification. A gap requires
                // checking the entire directory, including names omitted by the buffer.
                if ("fileName" in change && change.sequence === sequence + 1) {
                    yield* callTyped(fileProvisionning, change.fileName, change.event);
                } else {
                    scanning = true;
                    yield* callTyped(reconcileProfiles);
                    scanning = false;
                    if (!("event" in change)) break;
                    if (change.event === "replace") {
                        replaced = true;
                        break;
                    }
                }
                sequence = change.sequence;
            }
        } catch (error) {
            debug("Could not process customization profile changes", error);
        } finally {
            channel.close();
        }
        if (!replaced) yield* delayTyped(30_000);
    }
}

export function* watchProfileImports(requests: Channel<string>) {
    while (true) {
        const { sender } = yield* takeTyped(winCommonActions.initSuccess.build);
        if (sender?.type !== SenderType.Renderer || !sender.identifier) continue;
        const libraryId = yield* selectTyped((state: RootState) => state.win.session.library.identifier);
        if (sender.identifier !== libraryId) continue;

        yield* raceTyped({
            reset: takeTyped([winActions.library.openSucess.ID, winActions.session.unregisterLibrary.ID]),
            imports: callTyped(function* () {
                // The library may still be restoring its previously active profile.
                while ((yield* selectTyped((state: RootState) => state.customization.lock.state)) !== "IDLE") {
                    yield* takeTyped(customizationActions.lock.build);
                }
                while (true) {
                    const source = yield* takeTyped(requests);
                    yield* putTyped(customizationActions.acquire.build(source));
                }
            }),
        });
    }
}

export function saga(profileRequests: Channel<string>) {
    return all([
        spawn(watchProfileChanges),
        spawn(function*() {

            const chan = getOpenFileFromCliChannel();

            debug(`openFileFromCliChannel loaded and ready, ${chan}, ${typeof chan}`);

            while (true) {

                debug("Wait an event from the queue openFileFromCliChannel ...");

                try {
                    const filePath = yield* takeTyped(chan);

                    debug(`Receive ${filePath} from openFileFromCliChannel`);

                    const fileName = path.basename(filePath);
                    const extension = path.extname(fileName).toLowerCase();
                    if (extension === EXT_THORIUM) {

                        debug("It's a custom profile extension");
                        debug("AppActivate Thorium and acquire (provision/activate) the profile");

                        yield* callTyped(appActivate);
                        yield* putTyped(profileRequests, filePath);
                        continue ;
                    }

                    const pubViewArray = yield* callTyped(importFromFs, filePath, true /* willBeImmediatelyFollowedByOpen */);
                    const pubView = Array.isArray(pubViewArray) ? pubViewArray[0] : pubViewArray;
                    if (pubView) {
                        yield* callTyped(appActivate);
                        yield put(readerActions.openRequest.build(pubView.identifier));
                    }

                } catch (e) {

                    debug("ERROR to importFromFs and to open the publication");
                    debug(e);
                    yield* putTyped(toastActions.openRequest.build(ToastType.Error, getTranslator().translate("message.notifications.openFileFailed")));
                }
            }

        }),
        spawn(function*() {
            const chan = getOpenTitleFromCliChannel();

            while (true) {

                try {
                    const title = yield* takeTyped(chan);

                    const pubViewArray = yield* callTyped(search, title);
                    const pubView = Array.isArray(pubViewArray) ? pubViewArray[0] : pubViewArray;
                    if (pubView) {

                        yield* callTyped(appActivate);

                        yield put(readerActions.openRequest.build(pubView.identifier));
                    }

                } catch (e) {

                    debug("ERROR to search the title in db and to open the publication");
                    debug(e);
                }
            }

        }),
        spawn(function*() {
            const chan = getOpenUrlWithThoriumSchemeEventChannel();

            while (true) {

                try {
                    const url = yield* takeTyped(chan);

                    // const prom = new Promise<boolean>(
                    //     (res, _rej) => {

                    //         const request = net.request({ method: "HEAD", url });
                    //         request.on("response", (response) => {
                    //             debug(`URL: ${url}`);
                    //             debug(`STATUS: ${response.statusCode}`);
                    //             debug(`HEADERS: ${JSON.stringify(response.headers)}`);

                    //             if (response.headers["content-type"] === mimeTypes["thorium"]) {
                    //                 debug("This is a thorium custom profile extension");

                    //                 res(true);
                    //             }
                    //         });
                    //     });

                    // debug("THORIUM event custom url scheme received :");
                    // debug("HEAD request to ", url);
                    // const {a: __isATimeout, b: isAProfileExtension} = yield* raceTyped({ a: delayTyped(10000), b: callTyped(() => prom) });
                    // if (isAProfileExtension) {
                    //     yield* putTyped(customizationActions.acquire.build(url));
                    //     return ;
                    // }

                    // handle thorium://<token>/...
                    if (url.startsWith(`${URL_PROTOCOL_APP_HANDLER_THORIUM}://${URL_HOST_CUSTOMPROFILE}/`)) {
                        const profileUrl = url.replace(`${URL_PROTOCOL_APP_HANDLER_THORIUM}://${URL_HOST_CUSTOMPROFILE}/`, "http://");
                        debug("THORIUM customization-profile url", profileUrl);
                        yield* putTyped(profileRequests, profileUrl);
                        continue ;
                    }

                    let theUrl = url;
                    let lcpHashedPassphrase: string | undefined;

                    // https://www.thoriumreader.com/en/badge/publication/
                    //
                    // https://www.thoriumreader.com/add/publication/?...
                    // com.thoriumreader.desktop:/add/publication/?...
                    if (
                        url.startsWith(`https://${URL_DOMAIN_APP_HANDLER_THORIUM_READER}/add/publication`) ||
                        url.startsWith(`${URL_PROTOCOL_APP_HANDLER_THORIUM_READER}:/add/publication`) || // single slash!
                        url.startsWith(`${URL_PROTOCOL_APP_HANDLER_THORIUM_READER_DESKTOP}:/add/publication`) // single slash!
                    ) {
                        const u = new URL(url);
                        theUrl = u.searchParams.get("publication");
                        // const title = u.searchParams.get("title") || theUrl;
                        // const author = u.searchParams.get("author");
                        // const cover = u.searchParams.get("cover");
                        lcpHashedPassphrase = getLcpHashedPassphrase(
                            u.searchParams.get("passphrase"),
                            u.searchParams.get("hashed_passphrase"),
                        );

                        if (!/^https?:\/\//.test(theUrl)) {
                            throw new Error("HTTP!! " + theUrl + " ------- " + url);
                        }
                    }

                    const openUrl = theUrl.replace(`${URL_PROTOCOL_APP_HANDLER_THORIUM}://`, "http://"); // HTTP to HTTPS redirect should be handled by the server

                    const link: IOpdsLinkView = {
                        url: openUrl,
                        properties: lcpHashedPassphrase ? {
                            lcpHashedPassphrase,
                        } : undefined,
                    };

                    const pubViewArray = (yield* callTyped(importFromLink, link, true /* willBeImmediatelyFollowedByOpen */)) as PublicationView | PublicationView[];
                    const pubView = Array.isArray(pubViewArray) ? pubViewArray[0] : pubViewArray;
                    if (pubView) {

                        yield* callTyped(appActivate);

                        yield put(readerActions.openRequest.build(pubView.identifier));
                    }

                } catch (e) {

                    debug("ERROR to importFromLink and to open the publication");
                    debug(e);
                    yield* putTyped(toastActions.openRequest.build(ToastType.Error, getTranslator().translate("message.notifications.openLinkFailed")));
                }
            }

        }),
        spawn(function*() {
            const chan = getOpenUrlWithOpdsSchemeEventChannel();

            while (true) {

                let dump = "";
                try {
                    const url = yield* takeTyped(chan);


                    dump = "#############################################\n";
                    dump += `take opds url from channel: URL="${url}"\n`;
                    dump += `Date: ${(new Date()).toISOString()}\n`;
                    // dump +=

                    if (url.startsWith(`${URL_PROTOCOL_OPDS}://${URL_HOST_OPDS_AUTH}/`)) {
                        debug("OPDS AUTH: ", `${URL_PROTOCOL_OPDS}://${URL_HOST_OPDS_AUTH}/`);
                        dump += "This is an authentication flow\n";
                        // Inline authentication has no child window. Deliver the callback directly.
                        const forwarded = forwardOpdsAuthenticationRedirect(url);
                        dump += forwarded ? "Authentication callback forwarded\n" : "No authentication callback receiver\n";
                        yield* callTyped(appActivate);
                    } else {
                        let theUrl = url;
                        let title = url;
                        let feedColor: TOpdsFeedColor = OPDS_FEED_DEFAULT_COLOR;
                        let feedIcon: string | undefined;
                        let authenticationUrl: string | undefined;
                        let lcpHashedPassphrase: string | undefined;

                        // https://www.thoriumreader.com/en/badge/catalog/
                        //
                        // https://www.thoriumreader.com/add/catalog/?...
                        // com.thoriumreader.desktop:/add/catalog/?...
                        if (
                            url.startsWith(`https://${URL_DOMAIN_APP_HANDLER_THORIUM_READER}/add/catalog`) ||
                            url.startsWith(`${URL_PROTOCOL_APP_HANDLER_THORIUM_READER}:/add/catalog`) || // single slash!
                            url.startsWith(`${URL_PROTOCOL_APP_HANDLER_THORIUM_READER_DESKTOP}:/add/catalog`) // single slash!
                        ) {
                            const u = new URL(url);
                            const catalogUrls = getCatalogUrls(u.searchParams);
                            theUrl = catalogUrls.url;
                            authenticationUrl = catalogUrls.authenticationUrl;
                            title = u.searchParams.get("title") || theUrl;
                            lcpHashedPassphrase = getLcpHashedPassphrase(
                                u.searchParams.get("passphrase"),
                                u.searchParams.get("hashed_passphrase"),
                            );
                            feedIcon = yield* callTyped(() => downloadOpdsFeedIcon(
                                getOpdsFeedIconUrl(u.searchParams.get("icon")),
                            ));
                            // const banner = u.searchParams.get("banner");
                            // const open_in = u.searchParams.get("open_in");

                            // no color value do not save the default gray color
                            if (isOpdsFeedColor(u.searchParams.get("color"))) {
                                feedColor = getOpdsFeedColor(u.searchParams.get("color"));
                            }

                            if (!/^https?:\/\//.test(theUrl)) {
                                throw new Error("HTTP!! " + theUrl + " ------- " + url);
                            }

                            if (lcpHashedPassphrase) {
                                const lcpManager = diMainGet("lcp-manager");
                                yield* callTyped(() => lcpManager.saveGenericSecret(lcpHashedPassphrase));
                            }
                        }

                        const feed = yield* callTyped(addFeed, { title, url: theUrl, authenticationUrl, color: feedColor, icon: feedIcon }, "deeplink" as TCatalogAddAnalyticsOrigin);
                        if (feed) {

                            yield* callTyped(appActivate);

                            debug("Feed added ", feed);
                            dump += `feed added: ${feed}\n`;
                            debug("Open in library catalogs");
                            // open the feed in libraryWindow
                            yield put(historyActions.pushFeed.build(feed));
                        }
                    }
                    dump += "$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$44\n";

                } catch (e) {
                    debug("OPDS Deep link error");
                    debug(e);
                    yield* putTyped(toastActions.openRequest.build(ToastType.Error, getTranslator().translate("message.notifications.catalogLinkFailed")));
                } finally {
                    try { appendFileSyncWithRotation(appLogs, dump); } catch { }
                }
            }

        }),
        spawn(function*() {

            const chan = getOpdsNewCatalogsStringUrlChannel();

            while (true) {

                try {
                    const catalogsUrl = yield* takeTyped(chan);

                    const u = new URL(catalogsUrl);
                    if (!u) continue;

                    debug("CATALOGS URL CHANNEL ", catalogsUrl);
                    debug("start to import each feed from the 'catalogs' key");

                    // call api opds/browse in saga

                    const httpOpdsResult = yield* callTyped(browse, catalogsUrl);

                    if (httpOpdsResult.isFailure) continue;

                    const catalogs = httpOpdsResult.data?.opds?.catalogs;

                    if (!Array.isArray(catalogs)) continue;

                    for (const feed of catalogs) {

                        try {

                            const feedUrl = feed.catalogLinkView[0].url;
                            const u = new URL(feedUrl);
                            if (!u) continue;

                            debug("import the feed", feed.documentTitle, feedUrl);

                            // addFeed has a security to not duplicate a feed
                            yield* callTyped(addFeed, {
                                title: feed.documentTitle,
                                url: feedUrl,
                            }, "registry" as TCatalogAddAnalyticsOrigin);

                        } catch (e) {
                            debug("loop into catalogs list: Wrong feed format:", feed);
                            debug(e);
                        }

                    }

                } catch (e) {

                    debug("ERROR to import an opds catalogs from an OPDSFeed");
                    debug(e);
                }
            }

        }),
    ]);
}
