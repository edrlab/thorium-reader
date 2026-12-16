// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { ICustomizationManifestColor } from "readium-desktop/common/readium/customization/manifest";
import { customizationActions } from "readium-desktop/common/redux/actions";
import { selectActiveProfile } from "readium-desktop/common/redux/states/customization";
import { select as selectTyped, take as takeTyped } from "typed-redux-saga/macro";

const colors: Array<keyof ICustomizationManifestColor> = [
    "neutral", "primary", "secondary", "border", "background", "appName", "scrollbarThumb", "buttonsBorder",
];

// Each window renders the latest verified profile, even during a manual import.
// Removing overrides restores Thorium's stylesheet defaults without changing reader preferences.
export function* watchProfileTheme(style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty"> = document.documentElement.style) {
    let appliedId: string | undefined;
    let appliedRevision: string | undefined;
    while (true) {
        const profile = yield* selectTyped(selectActiveProfile);
        if (profile?.id !== appliedId || profile?.revision !== appliedRevision) {
            for (const scheme of ["light", "dark"] as const) {
                for (const color of colors) {
                    const property = `--theme-${color}_${scheme}`;
                    if (profile) style.setProperty(property, profile.presentation.theme.color[scheme][color]);
                    else style.removeProperty(property);
                }
            }
            appliedId = profile?.id;
            appliedRevision = profile?.revision;
        }
        yield* takeTyped([customizationActions.activating.ID, customizationActions.provisioning.ID]);
    }
}
