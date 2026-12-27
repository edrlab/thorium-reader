// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import * as CheckIcon from "readium-desktop/renderer/assets/icons/singlecheck-icon.svg";
import * as stylesSettings from "readium-desktop/renderer/assets/styles/components/settings.scss";
import SVG from "readium-desktop/renderer/common/components/SVG";

interface ISettingsCheckboxProps {
    name: string;
    label: string;
    description?: string;
    checked: boolean;
    disabled?: boolean;
    onChange: () => void;
    dir: "ltr" | "rtl";
}

export const SettingsCheckbox = React.forwardRef<HTMLLabelElement, ISettingsCheckboxProps>(
    ({ name, label, description, checked, disabled, onChange, ...labelProps }, ref) => (
        <label {...labelProps} ref={ref} htmlFor={name} className={stylesSettings.settings_checkbox}>
            <input type="checkbox" id={name} name={name} checked={checked} disabled={disabled}
                aria-labelledby={`${name}-label`} aria-describedby={description ? `${name}-description` : undefined}
                onChange={onChange} />
            <span aria-hidden="true">{checked && <SVG ariaHidden svg={CheckIcon} />}</span>
            <span>
                <span id={`${name}-label`}>{label}</span>
                {description && <small id={`${name}-description`}>{description}</small>}
            </span>
        </label>
    ),
);
SettingsCheckbox.displayName = "SettingsCheckbox";
