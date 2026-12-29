// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

export function restoreFocusAfterAnnotation(doc: Document, requestFocus: (deep: boolean) => void) {
    // A second focus request blurs the guest and can interrupt the next Shift+Arrow selection.
    const timer = setTimeout(() => {
        const active = doc.activeElement;
        if (doc.hasFocus() && (active === doc.body || active?.matches("#annotationButton:not(:checked)"))) {
            requestFocus(true);
        }
    }, 200);
    return () => clearTimeout(timer);
}
