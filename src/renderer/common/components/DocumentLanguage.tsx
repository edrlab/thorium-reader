// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { langStringIsRTL } from "@r2-shared-js/_utils/language-string";
import * as React from "react";
import { I18nProvider } from "react-aria-components";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";

/** Keep the application chrome language separate from individual publication languages. */
export const DocumentLanguage: React.FC<React.PropsWithChildren> = ({ children }) => {
    const locale = useSelector((state: ICommonRootState) => state.i18n.locale) || "en";
    React.useLayoutEffect(() => {
        document.documentElement.lang = locale;
        document.documentElement.dir = langStringIsRTL(locale) ? "rtl" : "ltr";
    }, [locale]);
    return <I18nProvider locale={locale}>{children}</I18nProvider>;
};
