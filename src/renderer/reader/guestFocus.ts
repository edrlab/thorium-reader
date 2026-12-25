// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

export function trackPublicationFocus(viewport: HTMLElement): () => void {
    const doc = viewport.ownerDocument;
    const win = doc.defaultView;
    // Tabbing into an Electron guest can blur the host window without matching :focus-within.
    const sync = () => {
        const active = doc.activeElement;
        viewport.toggleAttribute("data-webview-focus",
            doc.hasFocus() && active?.tagName === "WEBVIEW" && viewport.contains(active));
    };
    win.addEventListener("focus", sync, true);
    win.addEventListener("blur", sync, true);
    sync();
    return () => {
        win.removeEventListener("focus", sync, true);
        win.removeEventListener("blur", sync, true);
        viewport.removeAttribute("data-webview-focus");
    };
}
