// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesSettings from "readium-desktop/renderer/assets/styles/components/settings.scss";
import * as stylesGlobal from "readium-desktop/renderer/assets/styles/global.scss";
import * as stylesAnnotations from "readium-desktop/renderer/assets/styles/components/annotations.scss";
import { langStringIsRTL } from "@r2-shared-js/_utils/language-string";
import * as React from "react";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { settingsActions } from "readium-desktop/common/redux/actions";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import * as CheckIcon from "readium-desktop/renderer/assets/icons/singlecheck-icon.svg";
import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";
import { logAppSettingModified } from "./analytics";

const ProxySettings: React.FC<{}> = () => {

    const [__] = useTranslator();
    const locale = useSelector((state: ICommonRootState) => state.i18n.locale);
    const isRTL = langStringIsRTL(locale);
    const dispatch = useDispatch();
    const disableHttpProxy = useSelector((state: ILibraryRootState) =>
        state.settings.disableHttpProxy === true);

    const toggleDisableHttpProxy = () => {
        const nextDisableHttpProxy = !disableHttpProxy;
        dispatch(settingsActions.disableHttpProxy.build(nextDisableHttpProxy));
        logAppSettingModified("disable_http_proxy", nextDisableHttpProxy);
    };

    return (
        <section className={stylesSettings.section} style={{ gap: "10px" }}>
            <h3 dir={isRTL ? "rtl" : "ltr"}>{__("settings.proxy.title")}</h3>
            <div dir={isRTL ? "rtl" : "ltr"} className={stylesAnnotations.annotations_checkbox}>
                <input type="checkbox" id="disableHttpProxy" className={stylesGlobal.checkbox_custom_input} name="disableHttpProxy" checked={disableHttpProxy} onChange={toggleDisableHttpProxy} />
                <label htmlFor="disableHttpProxy" className={stylesGlobal.checkbox_custom_label}>
                    <div
                        tabIndex={0}
                        role="checkbox"
                        aria-checked={disableHttpProxy}
                        aria-label={__("settings.proxy.disableHttpProxy")}
                        onKeyDown={(e) => {
                            if (e.key === " ") {
                                e.preventDefault();
                            }
                        }}
                        onKeyUp={(e) => {
                            if (e.key === " ") {
                                e.preventDefault();
                                toggleDisableHttpProxy();
                            }
                        }}
                        className={stylesGlobal.checkbox_custom}
                        style={{ border: disableHttpProxy ? "2px solid transparent" : "2px solid var(--color-text-primary)", backgroundColor: disableHttpProxy ? "var(--color-brand-primary)" : "transparent" }}>
                        {disableHttpProxy ?
                            <SVG ariaHidden svg={CheckIcon} />
                            :
                            <></>
                        }
                    </div>
                    <div aria-hidden>
                        <h4 dir={isRTL ? "rtl" : "ltr"}>{__("settings.proxy.disableHttpProxy")}</h4>
                        <p dir={isRTL ? "rtl" : "ltr"}>{__("settings.proxy.disableHttpProxyDescription")}</p>
                    </div>
                </label>
            </div>
        </section>
    );
};

export default ProxySettings;
