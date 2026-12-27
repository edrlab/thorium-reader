// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { IReadiumElectronWebviewWindowState } from "./state";

export function isCaretNavigationKey(enabled: boolean, code: string) {
    return enabled && (code.startsWith("Arrow") || code === "Home" || code === "End" ||
        code === "PageUp" || code === "PageDown");
}

export function isReadingSelectionAnchor(target: HTMLElement) {
    const selection = target.ownerDocument.getSelection();
    return selection?.isCollapsed === false && target.contains(selection.anchorNode);
}

export function readingCaretRect(doc: Document) {
    const selection = doc.getSelection();
    const node = selection?.focusNode;
    if (!node || !doc.body.contains(node)) {
        return undefined;
    }
    const range = doc.createRange();
    range.setStart(node, selection.focusOffset);
    // A selection spanning columns can have a page-sized bounding box.
    range.collapse(true);
    const rect = range.getClientRects()[0];
    if (rect && (rect.height || rect.width)) {
        return rect;
    }
    // At a paragraph boundary Chromium may report an element offset with no caret box.
    if (node.nodeType === 1 && selection.focusOffset === 0) {
        return (node as Element).getClientRects()[0];
    }
    return undefined;
}

export function revealScrollableSelection(doc: Document): boolean {
    const scroller = doc.scrollingElement;
    if (!scroller || doc.getSelection()?.isCollapsed !== false) return false;
    const rect = readingCaretRect(doc);
    if (!rect) return false;

    // Keep the moving endpoint visible without focusing the old anchor or changing the native range.
    const height = doc.documentElement.clientHeight;
    if (rect.top < 0 || rect.height > height) {
        scroller.scrollTop += Math.floor(rect.top);
    } else if (rect.bottom > height) {
        scroller.scrollTop += Math.ceil(rect.bottom - height);
    }
    return true;
}

export function moveReadingCaretByPage(doc: Document, { previous, extend, horizontal, rtl }: {
    previous: boolean; extend: boolean; horizontal: boolean; rtl: boolean;
}) {
    const selection = doc.getSelection();
    const rect = readingCaretRect(doc);
    const scroller = doc.scrollingElement;
    if (!rect || !scroller || !selection?.focusNode) {
        return false;
    }

    // Chromium treats Page Down as a single line in a non-editable publication.
    // Hit-test the same point one viewport away, keeping the anchor inside this spine document.
    const axis = horizontal ? "scrollLeft" : "scrollTop";
    const before = scroller[axis];
    const { clientWidth, clientHeight } = doc.documentElement;
    const step = horizontal ? (rtl ? -clientWidth : clientWidth) : clientHeight;
    scroller[axis] += previous ? -step : step;
    if (scroller[axis] !== before) {
        const x = Math.max(1, Math.min(clientWidth - 1, rtl ? rect.right : rect.left));
        const y = Math.max(1, Math.min(clientHeight - 1, rect.top + rect.height / 2));
        const target = doc.caretRangeFromPoint(x, y);
        if (target && doc.body.contains(target.startContainer) &&
            target.comparePoint(selection.focusNode, selection.focusOffset) === (previous ? 1 : -1)) {
            if (extend) {
                selection.extend(target.startContainer, target.startOffset);
            } else {
                selection.collapse(target.startContainer, target.startOffset);
            }
            return true;
        }
        scroller[axis] = before;
        return false;
    }
    selection.modify(extend ? "extend" : "move", previous ? "backward" : "forward", "documentboundary");
    return true;
}

export function placeReadingCaret(
    doc: Document,
    { locationHashOverride: location, lastClickedTextChar }: Pick<IReadiumElectronWebviewWindowState,
        "locationHashOverride" | "lastClickedTextChar">,
) {
    const selection = doc.getSelection();
    if (!selection?.isCollapsed || !location || !doc.body.contains(location)) {
        return;
    }

    // A previous click can belong to a different page after a page turn.
    const text = lastClickedTextChar?.textNode;
    if (text?.nodeType === 3 && location.contains(text) && lastClickedTextChar.textNodeOffset >= 0 &&
        lastClickedTextChar.textNodeOffset <= text.textContent.length) {
        selection.collapse(text, lastClickedTextChar.textNodeOffset);
    } else {
        selection.collapse(location, 0);
    }
}
