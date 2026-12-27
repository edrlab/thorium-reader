// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { Publication } from "@r2-shared-js/models/publication";

export function getPageNavigationSource(publication: Publication, format: { isPdf: boolean; isDivina: boolean; isAudiobook: boolean }) {
    if (!publication || format.isDivina || format.isAudiobook) {
        return undefined;
    }
    if (format.isPdf) {
        return "pdf";
    }
    if (publication.PageList?.some(page => page.Title?.trim() && page.Href)) {
        return "pageList";
    }
    if (publication.Metadata?.Rendition?.Layout === "fixed" && publication.Spine?.some(page => page.Href)) {
        return "spine";
    }
    return undefined;
}
