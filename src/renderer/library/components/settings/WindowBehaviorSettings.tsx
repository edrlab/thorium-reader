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
import os from "node:os";
import { logAppSettingModified } from "./analytics";

const IS_WINDOWS = os.platform() === "win32";

const WindowBehaviorSettings: React.FC<{}> = () => {

    const [__] = useTranslator();
    const locale = useSelector((state: ICommonRootState) => state.i18n.locale);
    const isRTL = langStringIsRTL(locale);
    const dispatch = useDispatch();
    const minimizeLibraryToTray = useSelector((state: ILibraryRootState) =>
        state.settings.minimizeLibraryToTray === true);
    const keepLibraryWindowInBackgroundOnReaderOpen = useSelector((state: ILibraryRootState) =>
        state.settings.keepLibraryWindowInBackgroundOnReaderOpen === true);
    const keepLibraryWindowInBackgroundOnReaderClose = useSelector((state: ILibraryRootState) =>
        state.settings.keepLibraryWindowInBackgroundOnReaderClose === true);
    const oneReaderWindowPerPublication = useSelector((state: ILibraryRootState) =>
        state.settings.oneReaderWindowPerPublication === true);

    const toggleMinimizeLibraryToTray = () => {
        const nextMinimizeLibraryToTray = !minimizeLibraryToTray;
        dispatch(settingsActions.minimizeLibraryToTray.build(nextMinimizeLibraryToTray));
        logAppSettingModified("minimize_library_to_tray", nextMinimizeLibraryToTray);
    };
    const toggleKeepLibraryWindowInBackgroundOnReaderOpen = () => {
        const nextKeepLibraryWindowInBackgroundOnReaderOpen = !keepLibraryWindowInBackgroundOnReaderOpen;
        dispatch(settingsActions.keepLibraryWindowInBackgroundOnReaderOpen.build(nextKeepLibraryWindowInBackgroundOnReaderOpen));
        logAppSettingModified("minimize_library", nextKeepLibraryWindowInBackgroundOnReaderOpen);
    };
    const toggleKeepLibraryWindowInBackgroundOnReaderClose = () => {
        const nextKeepLibraryWindowInBackgroundOnReaderClose = !keepLibraryWindowInBackgroundOnReaderClose;
        dispatch(settingsActions.keepLibraryWindowInBackgroundOnReaderClose.build(nextKeepLibraryWindowInBackgroundOnReaderClose));
        logAppSettingModified("keep_library_background", nextKeepLibraryWindowInBackgroundOnReaderClose);
    };
    const toggleOneReaderWindowPerPublication = () => {
        const nextOneReaderWindowPerPublication = !oneReaderWindowPerPublication;
        dispatch(settingsActions.oneReaderWindowPerPublication.build(nextOneReaderWindowPerPublication));
        logAppSettingModified("user_one_reader_window", nextOneReaderWindowPerPublication);
    };

    return (
        <section className={stylesSettings.section} style={{ gap: "10px" }}>
            <h3 dir={isRTL ? "rtl" : "ltr"}>{__("settings.window.title")}</h3>
            {IS_WINDOWS && <SettingsCheckbox name="minimizeLibraryToTray" dir={isRTL ? "rtl" : "ltr"}
                checked={minimizeLibraryToTray} onChange={toggleMinimizeLibraryToTray}
                label={__("settings.window.minimizeLibraryToTray")}
                description={__("settings.window.minimizeLibraryToTrayDescription")} />}
            <SettingsCheckbox name="keepLibraryWindowInBackgroundOnReaderOpen" dir={isRTL ? "rtl" : "ltr"}
                checked={keepLibraryWindowInBackgroundOnReaderOpen} onChange={toggleKeepLibraryWindowInBackgroundOnReaderOpen}
                label={__("settings.window.keepLibraryWindowInBackgroundOnReaderOpen")}
                description={__("settings.window.keepLibraryWindowInBackgroundOnReaderOpenDescription")} />
            <SettingsCheckbox name="keepLibraryWindowInBackgroundOnReaderClose" dir={isRTL ? "rtl" : "ltr"}
                checked={keepLibraryWindowInBackgroundOnReaderClose} onChange={toggleKeepLibraryWindowInBackgroundOnReaderClose}
                label={__("settings.window.keepLibraryWindowInBackgroundOnReaderClose")}
                description={__("settings.window.keepLibraryWindowInBackgroundOnReaderCloseDescription")} />
            <SettingsCheckbox name="oneReaderWindowPerPublication" dir={isRTL ? "rtl" : "ltr"}
                checked={oneReaderWindowPerPublication} onChange={toggleOneReaderWindowPerPublication}
                label={__("settings.window.oneReaderWindowPerPublication")}
                description={__("settings.window.oneReaderWindowPerPublicationDescription")} />
        </section>
    );
};

export default WindowBehaviorSettings;
