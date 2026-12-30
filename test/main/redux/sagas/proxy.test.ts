// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { settingsActions } from "readium-desktop/common/redux/actions";
import { settingsReducer } from "readium-desktop/common/redux/reducers/settings";
import { applyMiddleware, combineReducers, createStore } from "redux";
import createSagaMiddleware from "redux-saga";

jest.mock("readium-desktop/main/network/proxy-agent", () => ({
    setHttpProxyEnabled: jest.fn(),
}));
jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));

import { setHttpProxyEnabled } from "readium-desktop/main/network/proxy-agent";
import * as proxySaga from "readium-desktop/main/redux/sagas/proxy";

const setHttpProxyEnabledMock = jest.mocked(setHttpProxyEnabled);

describe("main proxy saga", () => {
    beforeEach(() => {
        setHttpProxyEnabledMock.mockReset();
    });

    it("applies the persisted proxy setting on startup", () => {
        const sagaMiddleware = createSagaMiddleware();
        const store = createStore(
            combineReducers({ settings: settingsReducer }),
            applyMiddleware(sagaMiddleware),
        );

        sagaMiddleware.run(proxySaga.init);
        expect(setHttpProxyEnabledMock).toHaveBeenLastCalledWith(true);

        sagaMiddleware.run(function* () {
            yield proxySaga.saga();
        });
        store.dispatch(settingsActions.disableHttpProxy.build(true));
        expect(setHttpProxyEnabledMock).toHaveBeenLastCalledWith(false);

        store.dispatch(settingsActions.disableHttpProxy.build(false));
        expect(setHttpProxyEnabledMock).toHaveBeenLastCalledWith(true);
    });
});
