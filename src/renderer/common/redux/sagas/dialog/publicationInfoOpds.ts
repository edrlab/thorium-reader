// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { DialogTypeName } from "readium-desktop/common/models/dialog";
import { customizationActions, dialogActions } from "readium-desktop/common/redux/actions";
import { takeSpawnLatest } from "readium-desktop/common/redux/sagas/takeSpawnLatest";
import { selectActiveProfile } from "readium-desktop/common/redux/states/customization";
import { IOpdsLinkView, OPDS_NAVIGATION_REQUEST_PREFIX } from "readium-desktop/common/views/opds";
import { uuidv4 } from "readium-desktop/utils/uuid";
// eslint-disable-next-line local-rules/typed-redux-saga-use-typed-effects
import { call, delay, put } from "redux-saga/effects";
import {
    cancel as cancelTyped, fork as forkTyped, race as raceTyped, select as selectTyped, take as takeTyped,
} from "typed-redux-saga/macro";

import { opdsBrowse } from "../httpBrowser";

// Test URL : http://readium2.herokuapp.com/opds-v1-v2-convert/http%3A%2F%2Fmanybooks.net%2Fopds%2Fnew_titles.php

// Logger
const filename_ = "readium-desktop:renderer:redux:saga:publication-info-opds";
const debug = debug_(filename_);

// Triggered when the publication data are available from the API
function* updateOpdsInfoWithEntryLink(links: IOpdsLinkView[]) {

    if (!Array.isArray(links)) return;
    debug("updateOpdsInfoWithEntryLink", links);

    for (const link of links) {

        if (typeof link?.url !== "string") continue;
        const { b: action } = yield* raceTyped({
            a: delay(20000),
            b: call(opdsBrowse, link.url, OPDS_NAVIGATION_REQUEST_PREFIX + uuidv4()),
        });

        if (!action) {
            debug("updateOpdsInfoWithEntryLink timeout?", link.url);
            continue;
        }
        if (action.error) {
            debug("action error", action.payload);
            continue;
        }
        if (action?.payload?.isFailure) {
            debug("failure request", link.url);
            continue;
        }
        if (!Array.isArray(action.payload?.data?.opds?.publications)) {
            debug("not an opds feed with publications array");
            continue;
        }

        const { payload: { data: { opds: { publications } } } } = action;

        const [publication] = publications || [];
        if (publication) {
            publication.authorsLangString = publication.authorsLangString
                ? Array.isArray(publication.authorsLangString)
                    ? publication.authorsLangString
                    : [publication.authorsLangString]
                : undefined;
        }

        if (
            !action.error
            && publication?.documentTitle
            && Array.isArray(publication?.authorsLangString)
        ) {

            debug("dispatch");
            yield put(
                dialogActions.updateRequest.build<DialogTypeName.PublicationInfoOpds>(
                    {
                        publication,
                    },
                ),
            );

            // could be 401 OPDS Authentication document,
            // which we ignore in this case because should not occur with "entry" URLs (unlike "borrow", for example)
            debug("opds publication from publicationInfo received");

            // exit for loop
            break;
        }
    }
}

// Triggered when a publication-info-opds is asked
function* checkOpdsPublicationWatcher(action: dialogActions.openRequest.TAction) {

    debug("dialog open");

    if (action.payload?.type === DialogTypeName.PublicationInfoOpds) {

        debug("Triggered publication-info-opds");

        const dataPayload = (action.payload as
            dialogActions.openRequest.Payload<DialogTypeName.PublicationInfoOpds>).data;
        const { publication } = dataPayload;
        const { profileSource: source, workIdentifier } = publication;
        const profile = source && (yield* selectTyped(selectActiveProfile));
        if (source && (profile?.id !== source.id || profile.revision !== source.revision)) {
            yield put(dialogActions.closeRequest.build());
            return;
        }
        const card = profile?.opdsPublicationView.findIndex((book) => book.workIdentifier === workIdentifier);
        let revision = source?.revision;

        debug("publication entryLinksArray", publication.entryLinks);

        // dispatch the publication to publication-info even not complete
        yield put(dialogActions.updateRequest.build<DialogTypeName.PublicationInfoOpds>({
            publication,
            coverZoom: false,
        }));

        const details = publication.entryLinks?.length
            ? yield* forkTyped(updateOpdsInfoWithEntryLink, publication.entryLinks) : undefined;
        if (!source && !details) return;
        try {
            while (true) {
                const event = yield* takeTyped([
                    dialogActions.closeRequest.ID, customizationActions.activating.ID, customizationActions.provisioning.ID,
                ]);
                if (event.type === dialogActions.closeRequest.ID) return;
                if (!source) continue;
                const active = yield* selectTyped(selectActiveProfile);
                if (active?.id === source.id && active.revision === revision) continue;
                if (details?.isRunning()) yield* cancelTyped(details);

                // The slider mounts each card by position. Never retarget a dialog to another book.
                const next = active?.opdsPublicationView[card];
                if (active?.id !== source.id || !workIdentifier || next?.workIdentifier !== workIdentifier ||
                    profile.opdsPublicationView.some((book, index) => index !== card && book.workIdentifier === workIdentifier) ||
                    active.opdsPublicationView.some((book, index) => index !== card && book.workIdentifier === workIdentifier)) {
                    yield put(dialogActions.closeRequest.build());
                    return;
                }
                revision = active.revision;
                yield put(dialogActions.updateRequest.build<DialogTypeName.PublicationInfoOpds>({ publication: next, coverZoom: false }));
            }
        } finally {
            if (details?.isRunning()) yield* cancelTyped(details);
        }
    }
}

export function saga() {
    return takeSpawnLatest(
        dialogActions.openRequest.ID,
        checkOpdsPublicationWatcher,
        (e) => debug(e),
    );
}
