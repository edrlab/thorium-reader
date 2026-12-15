// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { Action } from "readium-desktop/common/models/redux";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import { contentTypeisOpdsAuth, parseContentType } from "readium-desktop/utils/contentType";

export const ID = "CUSTOMIZATION_TRIGGER_OPDS_AUTHENTICATION";

export interface Payload {
    profileId?: string;
    catalogHref: string;
    opdsAuthenticationHref: string;
}

export function build(catalogHref: string, opdsAuthenticationHref: string, profileId?: string): Action<typeof ID, Payload> {

    return {
        type: ID,
        payload: {
            profileId,
            catalogHref,
            opdsAuthenticationHref,
        },
    };
}
build.toString = () => ID; // Redux StringableActionCreator
export type TAction = ReturnType<typeof build>;

export function forProfile(profile: ICustomizationProfileProvisioned | undefined): TAction | undefined {
    const catalog = profile?.presentation.links?.find((link) => link.rel === "catalog");
    if (!catalog) return undefined;
    const auth = catalog.properties?.authenticate;
    const authUrl = typeof auth?.href === "string" && contentTypeisOpdsAuth(parseContentType(auth.type)) ? auth.href : "";
    return build(catalog.href, authUrl, profile.id);
}
