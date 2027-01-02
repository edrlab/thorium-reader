// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { describe, expect, it, jest } from "@jest/globals";
import { combineReducers, legacy_createStore as createStore } from "redux";
import { CodeError } from "readium-desktop/common/codeError.class";
import { apiActions } from "readium-desktop/common/redux/actions";
import { ApiState, LAST_API_SUCCESS_ID } from "readium-desktop/common/redux/states/api";
import { THttpGetBrowserResultView } from "readium-desktop/common/views/browser";
import { IOpdsLinkView, IOpdsPublicationView } from "readium-desktop/common/views/opds";
import { apiSubscribeFactory } from "readium-desktop/renderer/common/apiSubscribe";
import { BROWSE_OPDS_API_REQUEST_ID } from "readium-desktop/renderer/library/opds/constants";
import { opdsActions } from "readium-desktop/renderer/library/redux/actions";
import { libraryApiReducer } from "readium-desktop/renderer/library/redux/reducers/api";

const link: IOpdsLinkView = {
    url: "https://example.com/publication.epub",
    type: "application/epub+zip",
};

const publication: IOpdsPublicationView = {
    baseUrl: "https://example.com/catalog",
    documentTitle: "A publication",
    authorsLangString: [],
    numberOfPages: 0,
    catalogLinkView: [],
    openAccessLinks: [link],
};

describe("libraryApiReducer", () => {
    it.skip("TODO #4314: refresh the catalog after two feed lookups finish in the same millisecond", () => {
        const store = createStore(combineReducers({ api: libraryApiReducer }));
        const refresh = jest.fn<() => void>();
        const unsubscribe = apiSubscribeFactory(() => store)(["opds/updateFeed"], refresh);
        const clock = jest.spyOn(Date, "now").mockReturnValue(1000);
        try {
            for (const requestId of ["favorite", "list"]) {
                store.dispatch(apiActions.result.build({ requestId, moduleId: "opds", methodId: "findAllFeeds" }, []));
            }
            expect(refresh).toHaveBeenCalledTimes(1); // Initial load only.
            clock.mockReturnValue(2000);
            store.dispatch(apiActions.result.build({ requestId: "rename", moduleId: "opds", methodId: "updateFeed" },
                { title: "Updated catalog", favorite: false }));
            expect(refresh).toHaveBeenCalledTimes(2);
        } finally {
            clock.mockRestore();
            unsubscribe();
        }
    });

    it.skip("TODO #4314: refresh when a retried edit is the first successful request", () => {
        const store = createStore(combineReducers({ api: libraryApiReducer }));
        const edit = { requestId: "edit", moduleId: "opds", methodId: "updateFeed" } as const;
        const refresh = jest.fn<() => void>();
        const unsubscribe = apiSubscribeFactory(() => store)(["opds/updateFeed"], refresh);
        store.dispatch(apiActions.result.build(edit, new CodeError(503, "Offline")));
        expect(refresh).toHaveBeenCalledTimes(1);
        store.dispatch(apiActions.result.build(edit, { title: "Retry" }));
        expect(refresh).toHaveBeenCalledTimes(2);
        unsubscribe();
    });

    it("notifies once when editing a loaded catalog, cleans the request and stops on unsubscribe", () => {
        const store = createStore(combineReducers({ api: libraryApiReducer }));
        store.dispatch(apiActions.result.build({ requestId: "list", moduleId: "opds", methodId: "findAllFeeds" }, []));
        const edit = { requestId: "edit", moduleId: "opds", methodId: "updateFeed" } as const;
        const refresh = jest.fn(() => {
            if (store.getState().api.edit) store.dispatch(apiActions.clean.build(edit.requestId));
        });
        const unsubscribe = apiSubscribeFactory(() => store)(["opds/updateFeed"], refresh);
        store.dispatch(apiActions.result.build(edit, new CodeError(503, "Offline")));
        expect(refresh).toHaveBeenCalledTimes(1);
        store.dispatch(apiActions.result.build(edit, { title: "Retry" }));
        expect(store.getState().api.edit).toBeUndefined();
        expect(refresh).toHaveBeenCalledTimes(2);
        unsubscribe();
        store.dispatch(apiActions.result.build(edit, { title: "After leaving the catalog" }));
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it("keeps the imported publication attached in the cached OPDS payload", () => {
        const browserResult: THttpGetBrowserResultView = {
            url: "https://example.com/catalog",
            isFailure: false,
            isSuccess: true,
            data: {
                opds: {
                    title: "Catalog",
                    publications: [publication],
                },
            },
        };
        const state = {
            [LAST_API_SUCCESS_ID]: undefined,
            [BROWSE_OPDS_API_REQUEST_ID]: {
                data: {
                    time: 0,
                    error: false,
                    moduleId: "httpbrowser",
                    methodId: "browse",
                    result: browserResult,
                },
                lastSuccess: undefined,
                lastTime: 0,
            },
        } as ApiState<THttpGetBrowserResultView>;

        const updatedState = libraryApiReducer(
            state,
            opdsActions.publicationImported.build(link, "local-publication-id"),
        );

        expect(
            updatedState[BROWSE_OPDS_API_REQUEST_ID].data.result?.data?.opds?.publications?.[0].openAccessLinks?.[0]
                .localBookshelfPublicationId,
        ).toBe("local-publication-id");
        expect(state[BROWSE_OPDS_API_REQUEST_ID].data.result).toBe(browserResult);
    });
});
