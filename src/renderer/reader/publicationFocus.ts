// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

export function focusAfterNavigation(viewport: HTMLElement, focus: () => void) {
    const doc = viewport.ownerDocument;
    const origin = doc.activeElement;
    // Let the chapter load and paginate, but respect a newer focus choice in the reader.
    setTimeout(() => {
        const active = doc.activeElement;
        // React Aria restores focus to Navigation when the chapter picker closes.
        const restored = active?.matches("[data-reader-navigation-trigger][aria-expanded='false']");
        if (viewport.isConnected && (restored || active === origin || active === doc.body || viewport.contains(active))) {
            focus();
        }
    }, 800);
}
