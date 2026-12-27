// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

export function canSwitchNotePanels(doc: Document) {
    const active = doc.activeElement;
    // A tab panel can lose focus between the modifier and letter events.
    // Only the navigation dialog may claim that gap, never a nested overlay.
    if (active === doc.body) {
        // React Aria also gives notifications the alertdialog role.
        const overlays = Array.from(doc.querySelectorAll("[role=dialog], [role=alertdialog], [role=listbox]"))
            .filter((element) => !element.closest("[data-toast-region], [inert], [aria-hidden=true]"));
        return overlays.length === 1 && overlays[0].hasAttribute("data-reader-menu");
    }
    return active?.closest("[role=dialog], [role=alertdialog]")?.hasAttribute("data-reader-menu") &&
        !active.closest("input, textarea, select, [contenteditable=true]");
}

export function focusAfterNavigation(viewport: HTMLElement, focus: () => void, source: "menu" | "spine" = "menu") {
    const doc = viewport.ownerDocument;
    const origin = doc.activeElement;
    // Let the chapter load and paginate, but respect a newer focus choice in the reader.
    setTimeout(() => {
        const active = doc.activeElement;
        // React Aria restores focus to Navigation when the chapter picker closes.
        const restored = source === "menu" && active?.matches("[data-reader-navigation-trigger][aria-expanded='false']");
        // Moving through the main landmark can strand focus there while the next chapter loads.
        if (source === "spine" && active?.tagName === "WEBVIEW" && viewport.contains(active)) {
            return;
        }
        if (viewport.isConnected && (restored || active === origin || active === doc.body || viewport.contains(active))) {
            focus();
        }
    }, source === "spine" ? 200 : 800);
}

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

export function restoreFocusAfterAnnotation(doc: Document, requestFocus: (deep: boolean) => void) {
    // A second focus request blurs the guest and can interrupt the next Shift+Arrow selection.
    setTimeout(() => {
        const active = doc.activeElement;
        if (doc.hasFocus() && !doc.querySelector("[data-reader-menu]") &&
            (active === doc.body || active?.matches("#annotationButton:not(:checked)"))) {
            requestFocus(true);
        }
    }, 200);
}
