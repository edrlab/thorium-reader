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

export interface ICaretToggleShortcut {
    key: string;
    alt?: boolean;
    control?: boolean;
    shift?: boolean;
    meta?: boolean;
}

// Exact match, modifiers included: Shift+Home extends a selection and must
// not be read as a plain Home toggle, whatever order the keys are released in.
export function isCaretToggleShortcut(shortcut: ICaretToggleShortcut | undefined, ev: {
    code: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean;
}) {
    return !!shortcut && shortcut.key === ev.code &&
        !!shortcut.alt === ev.altKey && !!shortcut.control === ev.ctrlKey &&
        !!shortcut.meta === ev.metaKey && !!shortcut.shift === ev.shiftKey;
}

export interface ICaretKeyModifiers {
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
}

export function isCaretNavigation(enabled: boolean, code: string, modifiers: ICaretKeyModifiers) {
    return isCaretNavigationKey(enabled, code) &&
        !modifiers.ctrlKey && !modifiers.metaKey && !modifiers.altKey;
}

// Navigation keys are tracked whether or not caret browsing is on, and the
// keyup payload reports the keydown modifiers: releasing Shift before Home
// must not read as a plain Home toggle while caret browsing is off, and
// releasing Ctrl before PageDown must not turn a chapter shortcut into
// caret navigation while it is on. Auto-repeat keydowns keep the initial
// snapshot as well: Shift+Home held, Shift released, then a repeat Home
// (repeat=true, no Shift) is still the Shift+Home gesture, not a toggle,
// and must not overwrite the recorded Shift before the keyup.
export class CaretKeyModifierTracker {
    private readonly atKeyDown = new Map<string, ICaretKeyModifiers>();

    public recordKeyDown(code: string, modifiers: ICaretKeyModifiers, always = false, repeat = false) {
        if ((always || isCaretNavigationKey(true, code)) && !(repeat && this.atKeyDown.has(code))) {
            this.atKeyDown.set(code, {
                altKey: modifiers.altKey, ctrlKey: modifiers.ctrlKey,
                metaKey: modifiers.metaKey, shiftKey: modifiers.shiftKey,
            });
        }
    }

    public recordedModifiers(code: string) {
        const modifiers = this.atKeyDown.get(code);
        return modifiers ? { ...modifiers } : undefined;
    }

    public resolveKeyUp(enabled: boolean, code: string, modifiers: ICaretKeyModifiers) {
        const effective = this.atKeyDown.get(code) ?? modifiers;
        this.atKeyDown.delete(code);
        return { ...effective, caretNavigation: isCaretNavigation(enabled, code, effective) };
    }

    public clear() {
        this.atKeyDown.clear();
    }
}

export function isReadingSelectionAnchor(target: HTMLElement) {
    const selection = target.ownerDocument.getSelection();
    return selection?.isCollapsed === false && target.contains(selection.anchorNode);
}

// A caret is a collapsed selection. With Shift held, the anchor stays put and the
// focus moves, even when the user reverses direction across a CSS column break.
//
//   Forward     [anchor -----> | -----> focus]
//   Backward    [focus <------ | <----- anchor]
//
// The whole range's bounding box can cover both columns. Measure a separate range
// at the focus so revealing that endpoint leaves the native selection intact.
export function readingCaretRect(doc: Document) {
    const selection = doc.getSelection();
    const node = selection?.focusNode;
    if (!node || !doc.body.contains(node)) {
        return undefined;
    }
    const range = doc.createRange();
    range.setStart(node, selection.focusOffset);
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

    // Native Page Down can move only one line in read-only text. Move the viewport
    // by one screen (a whole spread in two-column mode), then hit-test the caret's
    // old screen coordinates. Shift keeps the original anchor via Selection.extend().
    const axis = horizontal ? "scrollLeft" : "scrollTop";
    const before = scroller[axis];
    const { clientWidth, clientHeight } = doc.documentElement;
    const step = horizontal ? (rtl ? -clientWidth : clientWidth) : clientHeight;
    scroller[axis] += previous ? -step : step;
    if (scroller[axis] !== before) {
        const x = Math.max(1, Math.min(clientWidth - 1, rtl ? rect.right : rect.left));
        const y = Math.max(1, Math.min(clientHeight - 1, rect.top + rect.height / 2));
        const target = doc.caretRangeFromPoint(x, y);
        // A hit in a gap can resolve to the wrong side of the old focus. Check DOM
        // order even in RTL and undo the scroll if Chromium found no usable target.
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
    // At the scroll limit, move to the start or end of this document. A range cannot span two documents.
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
