// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesSettings from "readium-desktop/renderer/assets/styles/components/settings.scss";
import { langStringIsRTL } from "@r2-shared-js/_utils/language-string";
import * as React from "react";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { settingsActions } from "readium-desktop/common/redux/actions";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import { SettingsCheckbox } from "./SettingsCheckbox";
import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";

const TelemetrySettings: React.FC<{}> = () => {

    const [__] = useTranslator();
    const locale = useSelector((state: ICommonRootState) => state.i18n.locale);
    const isRTL = langStringIsRTL(locale);
    const dispatch = useDispatch();
    const disableGoogleAnalyticsTelemetry = useSelector((state: ILibraryRootState) =>
        state.settings.disableGoogleAnalyticsTelemetry === true);

    const toggleDisableGoogleAnalyticsTelemetry = () => {
        dispatch(settingsActions.disableGoogleAnalyticsTelemetry.build(!disableGoogleAnalyticsTelemetry));
    };

    return (
        <section className={stylesSettings.section} style={{ gap: "10px" }}>
            <h3 dir={isRTL ? "rtl" : "ltr"}>{__("settings.telemetry.title")}</h3>
            <SettingsCheckbox name="disableGoogleAnalyticsTelemetry" dir={isRTL ? "rtl" : "ltr"}
                checked={disableGoogleAnalyticsTelemetry} onChange={toggleDisableGoogleAnalyticsTelemetry}
                label={__("settings.telemetry.disableTelemetryMeasurements")}
                description={__("settings.telemetry.disableTelemetryMeasurementsDescription")} />
        </section>
    );
};

export default TelemetrySettings;
