// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

// import { comparePublisherReaderConfig } from "readium-desktop/common/publisherConfig";

import debug_ from "debug";
import { dialog } from "electron";
import { readerIpc } from "readium-desktop/common/ipc";
import { opdsProgressionIsNewer } from "readium-desktop/common/models/opdsProgression";
import { ReaderConfig, ReaderInfo } from "readium-desktop/common/models/reader";
import { SenderType, type WithSender } from "readium-desktop/common/models/sync";
import { resolveEffectiveReaderConfig } from "readium-desktop/common/readerConfig/resolveEffectiveReaderConfig";
import { stripGlobalOnlyReaderConfigKeys } from "readium-desktop/common/readerConfig/updateScopes";
import { readerActions, winCommonActions } from "readium-desktop/common/redux/actions";
import { takeSpawnEvery } from "readium-desktop/common/redux/sagas/takeSpawnEvery";
import type { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";
import { readerConfigInitialState } from "readium-desktop/common/redux/states/reader";
import { IAllowCustomConfigState } from "readium-desktop/common/redux/states/renderer/allowCustom";
import { IReaderStateReader } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { settingsKeepLibraryWindowInBackgroundOnReaderCloseIsEnabled } from "readium-desktop/common/redux/states/settings";
import { sqliteTableSelectAllNotesWherePubId } from "readium-desktop/main/db/sqlite/note";
import { deleteReaderWindowInDi, diMainGet, getLibraryWindowFromDi } from "readium-desktop/main/di";
import { streamerActions, winActions } from "readium-desktop/main/redux/actions";
import { debounceOpdsProgression } from "readium-desktop/main/redux/sagas/opdsProgression";
import { RootState } from "readium-desktop/main/redux/states";
import { getOpdsProgression } from "readium-desktop/main/services/opdsProgression";
import { error } from "readium-desktop/main/tools/error";
import { sameReadingLocator } from "readium-desktop/main/tools/readingLocator";
import { ContentType, parseContentType } from "readium-desktop/utils/contentType";
import { ObjectValues } from "readium-desktop/utils/object-keys-values";
// eslint-disable-next-line local-rules/typed-redux-saga-use-typed-effects
import { all, put } from "redux-saga/effects";
import { call as callTyped, select as selectTyped } from "typed-redux-saga/macro";

// Logger
const filename_ = "readium-desktop:main:redux:sagas:win:reader";
const debug = debug_(filename_);
debug("_");

const __readerWithSamePubIdGotTheLockMap = new Map<string, string>(); // K: publicationIdentifier V: windowIdentifier
const __localProgressionSnapshotMap = new Map<string, {
    publicationIdentifier: string;
    hasLocator: boolean;
    locator: MiniLocatorExtended["locator"] | undefined;
    locatorModifiedTime: number | undefined;
    rendererBaselineLocator: MiniLocatorExtended["locator"] | undefined;
    meaningfulLocatorChangeTime: number | undefined;
    retrievalStarted: boolean;
}>();

// event receive when reader window.webcontent send 'did-finish-load'
function* winOpen(action: winActions.reader.openSucess.TAction) {

    const { readerWindow, publicationIdentifier: pubId, windowIdentifier: winId } = action.payload;
    debug(`reader winId=${winId} -> winOpen pubId=${pubId}`);

    if (readerWindow.isDestroyed()) {
        debug("readerWindow distroyed -> exit on winId=${winId} -> pubId=${pubId}");
        return ;
    }
    const webContents = readerWindow.webContents;
    const screenReaderActivate = yield* selectTyped((_state: RootState) => _state.screenReader.activate);
    const screenReaderDenied = yield* selectTyped((_state: RootState) => _state.screenReader.denied);
    const locale = yield* selectTyped((_state: RootState) => _state.i18n.locale);
    const readerSession = yield* selectTyped((_state: RootState) => _state.win.session.reader[winId]);

    // registry.reader disabled, reducers disabled
    // const readerRegistry = yield* selectTyped((_state: RootState) => _state.win.registry.reader[winId])

    const readerDefaultConfig = yield* selectTyped((_state: RootState) => _state.reader.defaultConfig);
    const readerDefaultConfigByFormat = yield* selectTyped((_state: RootState) => _state.reader.defaultConfigByFormat);
    const publicationConfigRaw = (pubId
        ? yield* callTyped(() => diMainGet("publication-data").readJsonObj(pubId, "config"))
        : undefined) as Partial<ReaderConfig> | undefined;
    const publicationConfig = publicationConfigRaw
        ? stripGlobalOnlyReaderConfigKeys(publicationConfigRaw)
        : undefined;
    const migratePresetTab = publicationConfig?.readerSettingsSection === "tab-preset";
    if (migratePresetTab) {
        publicationConfig.readerSettingsSection = "tab-display";
    }
    if (pubId && publicationConfigRaw && (migratePresetTab || Object.keys(publicationConfig).length !== Object.keys(publicationConfigRaw).length)) {
        // Persist legacy tab migration and remove global-only keys from local settings.
        yield* callTyped(() => diMainGet("publication-data").writeJsonObj(pubId, "config", publicationConfig));
    }
    const config = resolveEffectiveReaderConfig({
        globalConfig: readerDefaultConfig,
        globalConfigByFormat: readerDefaultConfigByFormat,
        publicationConfig,
        publicationView: readerSession.reduxState.info.publicationView,
    });
    if (pubId && !publicationConfig) {
        // Persist first-open local settings snapshot so later global changes do not
        // alter publications that already have a local config.
        yield* callTyped(() => diMainGet("publication-data").writeJsonObj(pubId, "config", stripGlobalOnlyReaderConfigKeys(config)));
    }
    const locator = (yield* callTyped(() => diMainGet("publication-data").readJsonObj(pubId, "locator"))) as MiniLocatorExtended | undefined; // TODO: type object and not locator
    const locatorModifiedTime = yield* callTyped(() =>
        diMainGet("publication-data").getFileLastModifiedTime(pubId, "locator"));
    __localProgressionSnapshotMap.set(winId, {
        publicationIdentifier: pubId,
        hasLocator: typeof locator?.locator?.href === "string" && locator.locator.href.length > 0,
        locator: locator?.locator,
        locatorModifiedTime,
        rendererBaselineLocator: locator?.locator,
        meaningfulLocatorChangeTime: undefined,
        retrievalStarted: false,
    });
    const disableRTLFlip = (yield* callTyped(() => diMainGet("publication-data").readJsonObj(pubId, "disableRTLFlip"))) || undefined; // TODO: type object and not disableRTLFlip
    const divina = (yield* callTyped(() => diMainGet("publication-data").readJsonObj(pubId, "divina"))) || undefined; // TODO: type object and note IDivinaState
    const noteTotalCount = (yield* callTyped(() => diMainGet("publication-data").readJsonObj(pubId, "noteTotalCount"))) || undefined; // TODO: type object
    const pdfConfig = (yield* callTyped(() => diMainGet("publication-data").readJsonObj(pubId, "pdfConfig"))) || undefined; // TODO: type object

    // not used by default, no need to persist
    const allowCustomConfig = (pubId
        ? yield* callTyped(() => diMainGet("publication-data").readJsonObj(pubId, "allowCustomConfig"))
        : undefined) as IAllowCustomConfigState | undefined;

    const keyboard = yield* selectTyped((_state: RootState) => _state.keyboard);
    const theme = yield* selectTyped((state: RootState) => state.theme);
    const transientConfigMerge = {...readerConfigInitialState, ...config};
    const creator = yield* selectTyped((_state: RootState) => _state.creator);
    const lcp = yield* selectTyped((state: RootState) => state.lcp);
    const noteExport = yield* selectTyped((state: RootState) => state.noteExport);

    const publicationRepository = diMainGet("publication-repository");
    let tag: string[] = [];
    try {
        tag = yield* callTyped(() => publicationRepository.getAllTags());
    } catch {
        // ignore
    }


    let gotTheLock = false;
    const winIdGotTheLock = pubId
        ? __readerWithSamePubIdGotTheLockMap.get(pubId)
        : true;
    if (winIdGotTheLock) {
        gotTheLock = false;
        debug(`reader ${winId} did not get the lock`);
    } else {
        __readerWithSamePubIdGotTheLockMap.set(pubId, winId);
        gotTheLock = true;
        debug(`reader ${winId} got the lock !!!`);
    }

    const notes = pubId
        ? yield* callTyped(() => sqliteTableSelectAllNotesWherePubId(pubId))
        : [];

    if (readerWindow.isDestroyed() || readerWindow.webContents.isDestroyed()) {
        debug("readerWindow or webcontents distroyed -> exit on winId=${winId} -> pubId=${pubId}");
        return ;
    }
    // The reader only subscribes to profile changes after receiving this snapshot.
    const { updates: _updates, ...customization } = yield* selectTyped((state: RootState) => state.customization);
    webContents.send(readerIpc.CHANNEL, {
        type: readerIpc.EventType.request,
        payload: {
            screenReader: {
                activate: screenReaderActivate,
                denied: screenReaderDenied,
            },
            i18n: {
                locale,
            },
            win: {
                identifier: winId,
            },
            reader: {
                // hydration from reader session disabled
                // ...(reader?.reduxState || {}), // reader.reduxState is normally always defined but for security reason, I prefer to do not change this !!!
                locator,
                // see issue https://github.com/edrlab/thorium-reader/issues/2532
                defaultConfig: {
                    ...readerDefaultConfig,
                    ttsVoices: [], // disable ttsVoice global preference for readium/speech lib
                    ttsVoice: null, // old key, need to migrate to ttsVoices 25/02/2025
                },
                defaultConfigByFormat: readerDefaultConfigByFormat,
                transientConfig: {
                    font: transientConfigMerge.font,
                    fontSize: transientConfigMerge.fontSize,
                    pageMargins: transientConfigMerge.pageMargins,
                    wordSpacing: transientConfigMerge.wordSpacing,
                    letterSpacing: transientConfigMerge.letterSpacing,
                    paraSpacing: transientConfigMerge.paraSpacing,
                    lineHeight: transientConfigMerge.lineHeight,
                },
                allowCustomConfig,
                // allowCustomConfig: {
                //     state: !comparePublisherReaderConfig(config, readerConfigInitialState),
                // },
                config,
                lock: gotTheLock,
                note: notes,
                disableRTLFlip: disableRTLFlip,
                info: {
                    filesystemPath: readerSession.reduxState.info.filesystemPath,
                    manifestUrlHttp: readerSession.reduxState.info.manifestUrlHttp,
                    manifestUrlR2Protocol: readerSession.reduxState.info.manifestUrlR2Protocol,
                    publicationIdentifier: readerSession.publicationIdentifier,
                    r2Publication: undefined, // see registerReader.ts and index_reader.ts hydration
                    publicationView: readerSession.reduxState.info.publicationView,
                    navigator: undefined, // see registerReader.ts and index_reader.ts
                } as ReaderInfo,
                highlight: undefined, // reader runtime state
                divina: divina,
                tts: undefined, // reader runtime state
                mediaOverlay: undefined, // reader runtime state
                noteTotalCount: noteTotalCount,
                pdfConfig: pdfConfig,
                opdsProgression: {},
            } as IReaderStateReader,
            keyboard,
            theme,
            creator,
            publication: {
                tag,
            },
            lcp,
            noteExport,
            customization,
        },
    } satisfies readerIpc.EventPayload);
}

function* trackOpdsProgressionLocatorChange(action: readerActions.setLocator.TAction) {
    const sender = (action as readerActions.setLocator.TAction & Partial<WithSender>).sender;
    const winId = sender?.identifier;
    if (sender?.type !== SenderType.Renderer || !winId) {
        return;
    }

    yield* debounceOpdsProgression(action);

    const localSnapshot = __localProgressionSnapshotMap.get(winId);
    const locator = action.payload.locator;
    if (!localSnapshot || sender.reader_pubId !== localSnapshot.publicationIdentifier ||
        typeof locator?.href !== "string" || !locator.href) {
        return;
    }

    if (!localSnapshot.rendererBaselineLocator) {
        // With no pre-open locator, the navigator's first report establishes the
        // automatic/default position. Later movement is meaningful local activity.
        localSnapshot.rendererBaselineLocator = locator;
        debug("OPDS progression: initial locator baseline", { winId, locations: locator.locations });
        return;
    }

    const sameLocator = sameReadingLocator(localSnapshot.rendererBaselineLocator, locator);
    if (!sameLocator) {
        localSnapshot.meaningfulLocatorChangeTime = Date.now();
    }
}

function* retrieveOpdsProgression(action: winCommonActions.initSuccess.TAction) {
    const sender = action.sender;
    const winId = sender?.identifier;
    const pubId = sender?.reader_pubId;
    if (sender?.type !== SenderType.Renderer || !winId || !pubId) {
        return;
    }

    const localSnapshot = __localProgressionSnapshotMap.get(winId);
    if (!localSnapshot || localSnapshot.retrievalStarted) {
        debug("OPDS progression: retrieval skipped", { winId, pubId, hasSnapshot: !!localSnapshot,
            retrievalStarted: localSnapshot?.retrievalStarted });
        return;
    }
    localSnapshot.retrievalStarted = true;
    debug("OPDS progression: retrieval started", { winId, pubId,
        hasLocalLocator: localSnapshot.hasLocator, localModifiedTime: localSnapshot.locatorModifiedTime });

    try {
        const publicationDocument = yield* selectTyped((state: RootState) => state.publication.db[pubId]);
        const progressionLink = publicationDocument?.opdsPublication?.progressionLink;
        const isEpub = publicationDocument?.files?.some((file) =>
            parseContentType(file.contentType) === ContentType.Epub,
        );
        if (!isEpub || !progressionLink?.url) {
            debug("OPDS progression: publication ineligible", { winId, isEpub, hasLink: !!progressionLink?.url });
            return;
        }

        const locale = yield* selectTyped((state: RootState) => state.i18n.locale);
        const progression = yield* callTyped(() => getOpdsProgression(progressionLink.url, locale));
        if (!progression || __localProgressionSnapshotMap.get(winId) !== localSnapshot) {
            debug("OPDS progression: response ignored", { winId, hasDocument: !!progression,
                snapshotStillActive: __localProgressionSnapshotMap.get(winId) === localSnapshot });
            return;
        }

        // Reader hydration can rewrite the same locator and refresh its mtime. Keep
        // using the pre-open timestamp for that case, but honor a genuinely changed
        // location if the user navigated while the network request was in flight.
        const latestLocator = (yield* callTyped(() =>
            diMainGet("publication-data").readJsonObj(pubId, "locator"))) as MiniLocatorExtended | undefined;
        const persistedLocatorChanged = localSnapshot.hasLocator &&
            typeof latestLocator?.locator?.href === "string" &&
            !sameReadingLocator(localSnapshot.locator, latestLocator.locator);
        // This is a conservative activity heuristic, not proof of user navigation.
        // Comparison applies the saved excerpt cap and ignores undefined properties.
        // Removing a populated caretInfo still counts as a locator change.
        // A change uses the latest local timestamp rather than the pre-open timestamp;
        // navigation or metadata rewrites during network latency can therefore suppress
        // an otherwise newer remote position. Reader initialization time alone is not
        // evidence that the saved reading position is newer.
        const localLocatorChanged = persistedLocatorChanged ||
            typeof localSnapshot.meaningfulLocatorChangeTime === "number";
        const persistedModifiedTime = persistedLocatorChanged
            ? yield* callTyped(() => diMainGet("publication-data").getFileLastModifiedTime(pubId, "locator"))
            : undefined;
        const localModifiedTime = localLocatorChanged
            ? Math.max(
                persistedModifiedTime || 0,
                localSnapshot.meaningfulLocatorChangeTime || 0,
            ) || undefined
            : localSnapshot.locatorModifiedTime;

        const missingChangeTimestamp = localLocatorChanged && typeof localModifiedTime !== "number";
        const hasLocalPosition = localSnapshot.hasLocator || localLocatorChanged;
        const remoteIsNewer = opdsProgressionIsNewer(progression.modified, localModifiedTime);
        const offerRemotePosition = !missingChangeTimestamp && (!hasLocalPosition || remoteIsNewer);
        const reason = missingChangeTimestamp ? "local change timestamp unavailable" :
            !hasLocalPosition ? "no local reading position" :
            remoteIsNewer ? "remote timestamp is newer than local timestamp" :
            "remote timestamp is not newer than local timestamp";
        // The remote service supplies only total progression, not a resource locator.
        debug("OPDS progression: resume decision\n%s", JSON.stringify({
            winId,
            pubId,
            preOpenedLocator: localSnapshot.locator,
            currentLocator: latestLocator?.locator,
            remoteLocator: { locations: { totalProgression: progression.progression } },
            localModified: typeof localModifiedTime === "number" && Number.isFinite(localModifiedTime) ?
                new Date(localModifiedTime).toISOString() : undefined,
            remoteModified: progression.modified,
            showDialog: offerRemotePosition,
            reason,
        }, undefined, 2));
        if (missingChangeTimestamp) {
            debug("OPDS progression: suppressed because local change timestamp is unavailable", { winId });
            return;
        }

        if (hasLocalPosition && !remoteIsNewer) {
            debug("OPDS progression: suppressed because remote position is not newer", { winId });
            return;
        }

        debug("OPDS progression: offering remote position", { winId, progression: progression.progression });
        yield put(readerActions.setOpdsProgression.build(winId, progression));
    } finally {
        if (__localProgressionSnapshotMap.get(winId) === localSnapshot) {
            __localProgressionSnapshotMap.delete(winId);
            debug("OPDS progression: retrieval finished, snapshot cleared", { winId });
        }
    }
}

function* winOpenError(action: winActions.reader.openError.TAction) {
    const { readerWindow, publicationIdentifier: pubId, windowIdentifier: winId, reason } = action.payload;
    __localProgressionSnapshotMap.delete(winId);
    debug(`ERRROR!!! reader winId=${winId} -> pubId=${pubId} failed to open`);

    try {
        if (!readerWindow.isDestroyed() && !readerWindow.webContents.isDestroyed()) {
            yield* callTyped(() => dialog.showMessageBox(readerWindow, { type: "error", title: "Failed to initialize the reader", message: `CRITICAL ERRROR!!! winId=${winId}; pubId=${pubId}; Failed to initialize the reader; it will now close. [${reason}]`}));
        }
    } catch (e) {
        debug(e);
    }

    yield put(readerActions.closeRequest.build(winId, pubId));
}

export function* winClose(windowIdentifier: string, publicationIdentifier: string) {

    debug(`reader windId=${windowIdentifier} -> winClose pubId=${publicationIdentifier}`);
    __localProgressionSnapshotMap.delete(windowIdentifier);
    const readersBeforeUnregistered = yield* selectTyped((state: RootState) => state.win.session.reader);
    if (!readersBeforeUnregistered[windowIdentifier]) {
        debug("ERROR: reader not found in the session list");
        // return; // continue to clean this broken state
    }
    deleteReaderWindowInDi(windowIdentifier);
    const winIdGotTheLock = __readerWithSamePubIdGotTheLockMap.get(publicationIdentifier);
    if (windowIdentifier === winIdGotTheLock) {
        __readerWithSamePubIdGotTheLockMap.delete(publicationIdentifier);
    }
    yield put(winActions.session.unregisterReader.build(windowIdentifier));
    yield put(streamerActions.publicationCloseRequest.build(publicationIdentifier));

    // readers in session updated
    const readers = yield* selectTyped((state: RootState) => state.win.session.reader);

    {
        const readersArray = ObjectValues(readers);
        const readersWithSamePubId = readersArray.filter(({publicationIdentifier: pubIdFromOtherReader}) => publicationIdentifier === pubIdFromOtherReader);
        const readerSamePubIdFirstWinId = readersWithSamePubId[0]?.identifier;
        if (readerSamePubIdFirstWinId) {
            __readerWithSamePubIdGotTheLockMap.set(publicationIdentifier, readerSamePubIdFirstWinId);
            yield put(readerActions.setTheLock.build(readerSamePubIdFirstWinId));
            debug(`reader ${readerSamePubIdFirstWinId} got the lock !!!`);
        }

        const keepLibraryWindowInBackgroundOnReaderClose = yield* selectTyped((state: RootState) =>
            settingsKeepLibraryWindowInBackgroundOnReaderCloseIsEnabled(state.settings));
        if (keepLibraryWindowInBackgroundOnReaderClose) {
            debug("keep library window in background on reader close");
        } else {
            try {
                const libraryWin = yield* callTyped(() => getLibraryWindowFromDi());

                debug("Nb of readers:", readersArray.length);
                debug("readers: ", readersArray);
                if (libraryWin && !libraryWin.isDestroyed() && !libraryWin.webContents.isDestroyed()) {
                    if (libraryWin.isMinimized()) {
                        libraryWin.restore();
                    } else if (!libraryWin.isVisible()) {
                        libraryWin.close();
                        return;
                    }
                    libraryWin.show(); // focuses as well
                }

            } catch (_err) {
                debug("can't load libraryWin from di");
            }
        }
    }

    {
        const readersSamePubId = Object.values(readers).filter((v) => v.publicationIdentifier === publicationIdentifier);
        if (readersSamePubId.length) {
            debug(`the reader with pubId=${publicationIdentifier} is not the last, ${readersSamePubId.length} remain(s) with the same publication identifier`);
            return;
        }

        // TODO: parallelize with Promise.allSettled
        // {
        //     const jsonObj = diMainGet("publication-data").getJsonObj(publicationIdentifier, "locator");
        //     if (jsonObj) {
        //         // finally save locator next to publication storage vault
        //         yield* callTyped(() => diMainGet("publication-storage").writeJsonObj(publicationIdentifier, "locator", jsonObj));
        //     }
        // }

        // TODO: enable publication-storage config saving
        // {
        //     const jsonObj = diMainGet("publication-data").getJsonObj(pubId, "config");
        //     if (jsonObj) {
        //         // finally save config next to publication storage vault
        //         yield* callTyped(() => diMainGet("publication-storage").writeJsonObj(pubId, "config", jsonObj));
        //     }
        // }

        // {
        //     const jsonObj = diMainGet("publication-data").getJsonObj(pubId, "disableRTLFlip");
        //     if (jsonObj) {
        //         // finally save disableRTLFlip next to publication storage vault
        //         yield* callTyped(() => diMainGet("publication-storage").writeJsonObj(pubId, "disableRTLFlip", jsonObj));
        //     }
        // }

        // {
        //     const jsonObj = diMainGet("publication-data").getJsonObj(pubId, "allowCustomConfig");
        //     if (jsonObj) {
        //         // finally save allowCustomConfig next to publication storage vault
        //         yield* callTyped(() => diMainGet("publication-storage").writeJsonObj(pubId, "allowCustomConfig", jsonObj));
        //     }
        // }

        // {
        //     const jsonObj = diMainGet("publication-data").getJsonObj(pubId, "divina");
        //     if (jsonObj) {
        //         // finally save divina next to publication storage vault
        //         yield* callTyped(() => diMainGet("publication-storage").writeJsonObj(pubId, "divina", jsonObj));
        //     }
        // }

        // {
        //     const jsonObj = diMainGet("publication-data").getJsonObj(pubId, "noteTotalCount");
        //     if (jsonObj) {
        //         // finally save noteTotalCount next to publication storage vault
        //         yield* callTyped(() => diMainGet("publication-storage").writeJsonObj(pubId, "noteTotalCount", jsonObj));
        //     }
        // }

        // {

        //     const jsonObj = diMainGet("publication-data").getJsonObj(pubId, "pdfConfig");
        //     if (jsonObj) {
        //         // finally save pdfConfig next to publication storage vault
        //         yield* callTyped(() => diMainGet("publication-storage").writeJsonObj(pubId, "pdfConfig", jsonObj));
        //     }
        // }

        // publication data must be closed at the end after publication-storage finish
        yield* callTyped(() => diMainGet("publication-data").close(publicationIdentifier));
    }
}

export function saga() {
    return all([
        takeSpawnEvery(
            winActions.reader.openSucess.ID,
            winOpen,
            (e) => error(filename_ + ":winOpen", e),
        ),
        takeSpawnEvery(
            winActions.reader.openError.ID,
            winOpenError,
            (e) => error(filename_ + ":winOpen", e),
        ),
        takeSpawnEvery(
            winCommonActions.initSuccess.ID,
            retrieveOpdsProgression,
            (e) => error(filename_ + ":retrieveOpdsProgression", e),
        ),
        takeSpawnEvery(
            readerActions.setLocator.ID,
            trackOpdsProgressionLocatorChange,
            (e) => error(filename_ + ":trackOpdsProgressionLocatorChange", e),
        ),
        // takeSpawnEvery(
        //     winActions.reader.closed.ID,
        //     winClose,
        //     (e) => error(filename_ + ":winClose", e),
        // ),
    ]);
}
