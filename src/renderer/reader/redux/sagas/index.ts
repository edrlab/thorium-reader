// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { ipcRenderer } from "electron";
import * as publicationInfoReaderAndLib from "readium-desktop/renderer/common/redux/sagas/dialog/publicationInfoReaderAndLib";
import * as publicationInfoSyncTag from "readium-desktop/renderer/common/redux/sagas/dialog/publicationInfosSyncTags";
// eslint-disable-next-line local-rules/typed-redux-saga-use-typed-effects
import { all, call, fork, take } from "redux-saga/effects";

import * as readerConfig from "./readerConfig";
import * as highlightHandler from "./highlight/handler";
import * as i18n from "./i18n";
import * as ipc from "./ipc";
import * as search from "./search";
import * as winInit from "./win";
import * as noteSaga from "./note";
import * as img from "./img";
import * as settingsOrMenuDialogOrDock from "./settingsOrMenu";
import { watchProfileTheme } from "readium-desktop/renderer/common/customization/profileTheme";
import { takeSpawnEvery, takeSpawnEveryChannel } from "readium-desktop/common/redux/sagas/takeSpawnEvery";
import { setTheme } from "readium-desktop/common/redux/actions/theme";
import {
    MediaOverlaysStateEnum,
    TTSStateEnum,
    mediaOverlaysListen,
    ttsListen,
    ttsLookAheadListen,
} from "@r2-navigator-js/electron/renderer";
import { eventChannel, buffers } from "redux-saga";
import { put as putTyped, take as takeTyped, select as selectTyped, call as callTyped, delay as delayTyped, spawn as spawnTyped } from "typed-redux-saga/macro";
import { readerLocalActionReader } from "../actions";
import { readerActions, winCommonActions } from "readium-desktop/common/redux/actions";
import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { spawnLeading } from "readium-desktop/common/redux/sagas/spawnLeading";
import { resourceCacheTimer } from "readium-desktop/common/redux/sagas/resourceCache";
import { createOrGetPdfEventBus } from "../../pdf/driver";
import { ActionWithSender, SenderType } from "readium-desktop/common/models/sync";
import { buildPublicationAnalyticsParams } from "readium-desktop/common/analytics/publication";
import { logEvent } from "readium-desktop/renderer/common/analytics";
import { TtsLookAheadSession } from "readium-desktop/renderer/reader/ttsLookAhead";
import { uuidv4 } from "readium-desktop/utils/uuid";
import {
    createTTSLookAheadLifecycle,
    watchTTSLookAheadLifecycle,
} from "./ttsLookAheadLifecycle";

// Logger
const filename_ = "readium-desktop:renderer:reader:saga:index";
const debug = debug_(filename_);
debug("_");

const isMediaOverlayListeningState = (state: MediaOverlaysStateEnum) =>
    state === MediaOverlaysStateEnum.PLAYING || state === MediaOverlaysStateEnum.PAUSED;

const isTTSListeningState = (state: TTSStateEnum) =>
    state === TTSStateEnum.PLAYING || state === TTSStateEnum.PAUSED;

export function getMediaOverlayStateChannel() {
    const channel = eventChannel<MediaOverlaysStateEnum>(
        (emit) => {

            const handler = (state: MediaOverlaysStateEnum) => {
                emit(state);
            };

            mediaOverlaysListen(handler);

            // eslint-disable-next-line @typescript-eslint/no-empty-function
            return () => {
                // no destrutor
            };
        },
        buffers.none(), // get latest
    );

    return channel;
}

export function* rootSaga() {

    yield take(winCommonActions.initRequest.ID);

    yield call(winInit.render);

    yield all([
        i18n.saga(),
        ipc.saga(),

        publicationInfoReaderAndLib.saga(),
        publicationInfoSyncTag.saga(),

        readerConfig.saga(),

        highlightHandler.saga(),

        search.saga(),

        noteSaga.saga(),

        img.saga(),

        settingsOrMenuDialogOrDock.saga(),

        takeSpawnEvery(
            setTheme.ID,
            (action: setTheme.TAction) => {
                const { payload: { name } } = action;
                document.body.setAttribute("data-theme", name);
            },
        ),

        spawnTyped(watchProfileTheme),
    ]);

    debug("SAGA-rootSaga() PRE INIT SUCCESS");

    const MOChannel = getMediaOverlayStateChannel();
    const ttsLookAheadLifecycle = createTTSLookAheadLifecycle({
        addBeforeUnload: (listener) => window.addEventListener("beforeunload", listener, { once: true }),
        createSession: () => new TtsLookAheadSession({
            createStreamId: uuidv4,
            send: (channel, message) => ipcRenderer.send(channel, message),
        }),
        listenLookAhead: ttsLookAheadListen,
        listenState: ttsListen,
        platform: process.platform,
        removeBeforeUnload: (listener) => window.removeEventListener("beforeunload", listener),
    });
    let listenEventLogged = false;
    function* logPublicationListenIfNeeded() {
        if (listenEventLogged) {
            return;
        }

        const publicationView = yield* selectTyped((state: IReaderRootState) => state.reader.info.publicationView);
        if (!publicationView || publicationView.isAudio) {
            return;
        }

        yield* spawnTyped(function*() {
            yield* callTyped(logEvent, "listen", buildPublicationAnalyticsParams(publicationView));
        });
        listenEventLogged = true;
    }

    yield all([
        takeSpawnEveryChannel(
            MOChannel,
            function* (state: MediaOverlaysStateEnum) {
                yield* putTyped(readerLocalActionReader.setMediaOverlayState.build(state));
                if (isMediaOverlayListeningState(state)) {
                    yield* logPublicationListenIfNeeded();
                }
            },
        ),
        fork(
            watchTTSLookAheadLifecycle,
            ttsLookAheadLifecycle,
            function* (state: TTSStateEnum) {
                yield* putTyped(readerLocalActionReader.setTTSState.build(state));
                if (isTTSListeningState(state)) {
                    yield* logPublicationListenIfNeeded();
                }
            },
        ),
        spawnTyped(function*() {

            let gotTheLock = yield* selectTyped((state: IReaderRootState) => state.reader.lock);
            if (!gotTheLock) {
                yield* takeTyped(readerActions.setTheLock.build);
            }

            gotTheLock = yield* selectTyped((state: IReaderRootState) => state.reader.lock);
            if (!gotTheLock) {
                throw new Error("unreachable!!!");
            }

            yield* delayTyped(1000); // wait for the reader start stabilisation (aka highlight mounting)

            const notes = yield* selectTyped((state: IReaderRootState) => state.reader.note);
            for (const note of notes) {

                yield* delayTyped(10); // 100 notes equals to 1 + 1 seconds , seems acceptable to not disturb user with a tiny compute machine
                yield* callTyped(noteSaga.noteUpdateExportSelectorFromLocatorExtended, note);
                yield* callTyped(noteSaga.noteUpdateLocatorExtendedFromImportSelector, note);
            }
        }),
        spawnLeading(resourceCacheTimer), // resourceCache memory cleaning
        takeSpawnEvery(
            readerActions.print.ID,
            function*(action: readerActions.print.TAction) {
                const { pageRange } = action.payload;

                if ((action as unknown as ActionWithSender)?.sender?.type !== SenderType.Main) {
                    return; // expect sender as main process
                }

                debug("READER PRINT FROM RENDERER PROCESS", action.payload);
                createOrGetPdfEventBus().dispatch("print", pageRange);
            },
            (e) => debug("readerActions.print", e),
        ),
    ]);


    debug("SAGA-rootSaga() INIT SUCCESS");

    // initSuccess triggered in reader.tsx didmount and publication loaded
    // yield put(winActions.initSuccess.build());

}
