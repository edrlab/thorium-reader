// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { settingsActions } from "readium-desktop/common/redux/actions";
import { takeSpawnLeading } from "readium-desktop/common/redux/sagas/takeSpawnLeading";
import { ISettingsState, settingsHttpProxyIsEnabled } from "readium-desktop/common/redux/states/settings";
import { setHttpProxyEnabled } from "readium-desktop/main/network/proxy-agent";
import { error } from "readium-desktop/main/tools/error";
// eslint-disable-next-line local-rules/typed-redux-saga-use-typed-effects
import { all } from "redux-saga/effects";
import { call as callTyped } from "typed-redux-saga/macro";

const filename_ = "readium-desktop:main:redux:sagas:proxy";

export const applyPersistedHttpProxySetting = (settings?: Partial<ISettingsState>) => {
    setHttpProxyEnabled(settingsHttpProxyIsEnabled(settings));
};

function* applyHttpProxySetting(action: settingsActions.disableHttpProxy.TAction) {
    yield* callTyped(setHttpProxyEnabled, !action.payload.disableHttpProxy);
}

export function saga() {
    return all([
        takeSpawnLeading(
            settingsActions.disableHttpProxy.ID,
            applyHttpProxySetting,
            (e) => error(filename_, e),
        ),
    ]);
}
