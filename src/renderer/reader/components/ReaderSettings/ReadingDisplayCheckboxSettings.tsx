// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesSettings from "readium-desktop/renderer/assets/styles/components/settings.scss";

import * as React from "react";

import * as CheckIcon from "readium-desktop/renderer/assets/icons/singlecheck-icon.svg";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { useReaderConfigAll, useSaveReaderConfigDebounced } from "readium-desktop/renderer/common/hooks/useReaderConfig";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { IReaderSettingsProps } from "readium-desktop/renderer/reader/components/options-values";

export const ReadingDisplayCheckboxSettings = ({
    disableRTLFlip,
    setDisableRTLFlip,
}:
    {
        disableRTLFlip: IReaderSettingsProps["disableRTLFlip"],
        setDisableRTLFlip: IReaderSettingsProps["setDisableRTLFlip"],
    },
) => {
    const [__] = useTranslator();

    const set = useSaveReaderConfigDebounced();
    const { enableMathJax, enablePageBreakMarginIndicators, reduceMotion, noFootnotes, noTemporaryNavTargetOutline, noRuby } = useReaderConfigAll();

    const options = [
        {
            id: "mathjax",
            name: "mathjax",
            label: __("reader.settings.mathjax"),
            checked: enableMathJax,
            onChange: () => {
                if (enableMathJax === false) {
                    // MathJax menu disabled => no need to disable pagination and switch to scroll
                    // set({ paged: false, enableMathJax: true });
                    set({ enableMathJax: true });
                    return;
                }
                set({ enableMathJax: false });
            },
        },
        {
            id: "enablePageBreakMarginIndicators",
            name: "enablePageBreakMarginIndicators",
            label: __("reader.settings.enablePageBreakMarginIndicators"),
            checked: enablePageBreakMarginIndicators,
            onChange: () => {
                set({ enablePageBreakMarginIndicators: !enablePageBreakMarginIndicators });
            },
        },
        {
            id: "reduceMotionCheckBox",
            name: "reduceMotionCheckBox",
            label: __("reader.settings.reduceMotion"),
            checked: reduceMotion,
            onChange: () => {
                set({ reduceMotion: !reduceMotion });
            },
        },
        {
            id: "noFootnotesCheckBox",
            name: "noFootnotesCheckBox",
            label: __("reader.settings.noFootnotes"),
            checked: noFootnotes,
            onChange: () => {
                set({ noFootnotes: !noFootnotes });
            },
        },
        {
            id: "noTemporaryNavTargetOutlineCheckBox",
            name: "noTemporaryNavTargetOutlineCheckBox",
            label: __("reader.settings.noTemporaryNavTargetOutline"),
            checked: noTemporaryNavTargetOutline,
            onChange: () => {
                set({ noTemporaryNavTargetOutline: !noTemporaryNavTargetOutline });
            },
        },
        {
            id: "noRubyCheckBox",
            name: "noRubyCheckBox",
            label: __("reader.settings.noRuby"),
            checked: noRuby,
            onChange: () => {
                set({ noRuby: !noRuby });
            },
        },
        {
            id: "noRTLFlipCheckBox",
            name: "noRTLFlipCheckBox",
            label: __("reader.settings.noRTLFlip"),
            checked: disableRTLFlip,
            onChange: () => {
                setDisableRTLFlip(!disableRTLFlip);
            },
        },
    ];

    return (
        <div>
            {options.map((option) => (
                <label key={option.id} className={stylesSettings.settings_checkbox}>
                    <input type="checkbox" id={option.id} name={option.name} checked={option.checked} onChange={option.onChange} />
                    <span aria-hidden>{option.checked && <SVG ariaHidden svg={CheckIcon} />}</span>
                    <span>{option.label}</span>
                </label>

            ))}
        </div>
    );
};
