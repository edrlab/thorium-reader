// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { availableLanguages } from "readium-desktop/common/services/translator";
import { IOpdsContributorView } from "readium-desktop/common/views/opds";
import { convertMultiLangStringToLangString } from "readium-desktop/common/language-string";
import { IStringMap } from "@r2-shared-js/models/metadata-multilang";

export const formatContributors = (
    publicationLanguages: Array<string> | undefined,
    contributors: (string | IStringMap)[] | IOpdsContributorView[] | undefined,
    locale: keyof typeof availableLanguages) => {

    const names: Array<{ lang: string; name: string }> = [];
    const publicationLang = publicationLanguages?.[0];
    for (const contributor of contributors || []) {
        const text = typeof contributor === "string" ? contributor : contributor.nameLangString || contributor as IStringMap;
        const [lang, name] = convertMultiLangStringToLangString(
            publicationLang && typeof text === "string" ? { [publicationLang]: text } : text, locale,
        );
        if (name) {
            names.push({ lang, name });
        }
    }
    return names;
};

export const formatContributorToString = (...args: Parameters<typeof formatContributors>): string =>
    formatContributors(...args).map(({ name }) => name).join(", ");
