// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

export function trackPublicationFocus(viewport: HTMLElement, windowEvents: NodeJS.EventEmitter): () => void {
    const doc = viewport.ownerDocument;
    const win = doc.defaultView;
    // Sample before the guest mounts. Entering a webview can blur the host document
    // while the native reader window still has focus.
    let windowFocused = doc.hasFocus();
    const sync = () => {
        viewport.toggleAttribute("data-publication-focus", windowFocused && viewport.contains(doc.activeElement));
    };
    const onWindowFocus = () => {
        windowFocused = true;
        sync();
    };
    const onWindowBlur = () => {
        windowFocused = false;
        sync();
    };
    windowEvents.on("window-focus", onWindowFocus);
    windowEvents.on("window-blur", onWindowBlur);
    win.addEventListener("focus", sync, true);
    win.addEventListener("blur", sync, true);
    sync();
    return () => {
        windowEvents.off("window-focus", onWindowFocus);
        windowEvents.off("window-blur", onWindowBlur);
        win.removeEventListener("focus", sync, true);
        win.removeEventListener("blur", sync, true);
        viewport.removeAttribute("data-publication-focus");
    };
}
