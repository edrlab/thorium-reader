// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import { langStringIsRTL } from "@r2-shared-js/_utils/language-string";
import * as React from "react";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { noteExport } from "readium-desktop/common/redux/actions";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import { SettingsCheckbox } from "./SettingsCheckbox";
import debounce from "debounce";
import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";
import { TextArea } from "react-aria-components";
import { noteExportHtmlMustacheTemplate } from "readium-desktop/common/readium/annotation/htmlTemplate";
import { logAppSettingModified } from "./analytics";

const OverloadNoteExportToHtml: React.FC<{}> = () => {

    const MAX_LEN = 100 * 1024;
    const [__] = useTranslator();
    const templateLabelId = React.useId();
    // const locale = useSelector((state: IRendererCommonRootState) => state.i18n.locale);
    const locale = useSelector((state: ICommonRootState) => state.i18n.locale);
    const isRTL = langStringIsRTL(locale);
    const dispatch = useDispatch();
    const enableCheckbox = useSelector((state: ILibraryRootState) => state.noteExport.overrideHTMLTemplate);
    const htmlContent = useSelector((state: ILibraryRootState) => state.noteExport.htmlContent);
    const textAreaRef = React.useRef<HTMLTextAreaElement>();
    const toggleEnableCheckbox = () => {
        const nextEnableCheckbox = !enableCheckbox;
        dispatch(noteExport.overrideHTMLTemplate.build(nextEnableCheckbox, htmlContent));
        logAppSettingModified("custom_annot_template", nextEnableCheckbox);
    };
    const updateHtmlContent = React.useCallback((str: string) => {
        const slicedStr = str.slice(0, MAX_LEN);
        dispatch(noteExport.overrideHTMLTemplate.build(true, slicedStr));
    }, [dispatch, MAX_LEN]);
    const updateHtmlContentDebounced = React.useMemo(() =>
        debounce(
            updateHtmlContent
            , 500)
        , [updateHtmlContent]);
    const resetHtmlContent = () => {
        dispatch(noteExport.overrideHTMLTemplate.build(enableCheckbox, noteExportHtmlMustacheTemplate));
        textAreaRef.current.value = noteExportHtmlMustacheTemplate;
        logAppSettingModified("default_annot_template", true);
    };

    return (<>

        <section style={{ position: "relative" }}>

            <h3 id={templateLabelId} dir={isRTL ? "rtl" : "ltr"}>{__("settings.note.export.overrideHTMLTemplate")}</h3>
            <SettingsCheckbox name="enableCheckbox" dir={isRTL ? "rtl" : "ltr"}
                checked={enableCheckbox} onChange={toggleEnableCheckbox}
                label={__("settings.note.export.enableCheckbox")} />
            {
                enableCheckbox ? <>
                    <TextArea aria-labelledby={templateLabelId} style={{ minWidth: "-webkit-fill-available", maxWidth: "-webkit-fill-available" }} name="htmlContent" wrap="hard" ref={textAreaRef} defaultValue={htmlContent} maxLength={MAX_LEN} onChange={(a) => updateHtmlContentDebounced(a.currentTarget.value)}></TextArea>
                    <button dir={isRTL ? "rtl" : "ltr"} className={stylesButtons.button_secondary_blue} onClick={resetHtmlContent}>{__("settings.note.export.applyDefaultTemplate")}</button>
                </>
                    : <></>
            }

        </section>
    </>);
};

export default OverloadNoteExportToHtml;
