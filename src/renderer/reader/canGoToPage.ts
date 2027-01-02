// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { Publication } from "@r2-shared-js/models/publication";

export function canGoToPage(
    publication: Publication | undefined,
    { isPdf, isDivina, isAudiobook }: { isPdf: boolean; isDivina: boolean; isAudiobook: boolean },
): boolean {
    if (!publication || isDivina || isAudiobook) {
        return false;
    }
    return isPdf || !!publication.PageList?.length ||
        (publication.Metadata?.Rendition?.Layout === "fixed" && !!publication.Spine?.length);
}
