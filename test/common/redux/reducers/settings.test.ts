// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { describe, expect, it } from "@jest/globals";
import { settingsActions } from "readium-desktop/common/redux/actions";
import { settingsReducer } from "readium-desktop/common/redux/reducers/settings";
import { ISettingsState, settingsHttpProxyIsEnabled } from "readium-desktop/common/redux/states/settings";

describe("settings HTTP proxy state", () => {
    it("is enabled by default for new and legacy persisted states", () => {
        expect(settingsReducer(undefined, settingsActions.disableHttpProxy.build(false)).disableHttpProxy).toBe(false);
        expect(settingsHttpProxyIsEnabled(undefined)).toBe(true);
        expect(settingsHttpProxyIsEnabled({})).toBe(true);
        expect(settingsHttpProxyIsEnabled({ disableHttpProxy: true })).toBe(false);
    });

    it("disables and re-enables the HTTP proxy", () => {
        const disabled: ISettingsState = settingsReducer(
            undefined,
            settingsActions.disableHttpProxy.build(true),
        );
        expect(disabled.disableHttpProxy).toBe(true);
        expect(settingsHttpProxyIsEnabled(disabled)).toBe(false);

        const enabled = settingsReducer(disabled, settingsActions.disableHttpProxy.build(false));
        expect(enabled.disableHttpProxy).toBe(false);
        expect(settingsHttpProxyIsEnabled(enabled)).toBe(true);
    });
});
