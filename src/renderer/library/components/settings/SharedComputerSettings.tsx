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
import { settingsLcpAutoDeleteExpiredPublicationsIsEnabled } from "readium-desktop/common/redux/states/settings";
import { logAppSettingModified } from "./analytics";

const SharedComputerSettings = () => {

    const [__] = useTranslator();
    const locale = useSelector((state: ICommonRootState) => state.i18n.locale);
    const isRTL = langStringIsRTL(locale);
    const dispatch = useDispatch();
    const lcpAutoDeleteExpiredPublications = useSelector((state: ILibraryRootState) =>
        settingsLcpAutoDeleteExpiredPublicationsIsEnabled(state.settings));
    const lcpAutoDeleteExpiredPublicationsForced = useSelector((state: ILibraryRootState) =>
        state.settings.lcpAutoDeleteExpiredPublicationsForced === true);

    const toggleLcpAutoDeleteExpiredPublications = () => {
        if (lcpAutoDeleteExpiredPublicationsForced) {
            return;
        }
        const nextLcpAutoDeleteExpiredPublications = !lcpAutoDeleteExpiredPublications;
        dispatch(settingsActions.lcpAutoDeleteExpiredPublications.build(nextLcpAutoDeleteExpiredPublications));
        logAppSettingModified("remove_expired", nextLcpAutoDeleteExpiredPublications);
    };

    return (
        <section className={stylesSettings.section} style={{ gap: "10px" }}>
            <h3 dir={isRTL ? "rtl" : "ltr"}>{__("settings.sharedComputer.title")}</h3>
            <SettingsCheckbox name="lcpAutoDeleteExpiredPublications" dir={isRTL ? "rtl" : "ltr"}
                checked={lcpAutoDeleteExpiredPublications} disabled={lcpAutoDeleteExpiredPublicationsForced}
                onChange={toggleLcpAutoDeleteExpiredPublications}
                label={__("settings.sharedComputer.lcpAutoDeleteExpiredPublications")}
                description={__("settings.sharedComputer.lcpAutoDeleteExpiredPublicationsDescription")} />
        </section>
    );
};

export default SharedComputerSettings;
