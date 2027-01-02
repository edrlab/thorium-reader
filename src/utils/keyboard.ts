// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

export interface TKeyboardShortcutModifiers {
    alt: boolean;
    control: boolean;
    shift: boolean;
    meta: boolean;
}

export interface TKeyboardShortcut extends Partial<TKeyboardShortcutModifiers> {
    key: string;
}

export interface IKeyboardEvent {
    readonly altKey: boolean;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly repeat?: boolean;
    readonly shiftKey: boolean;
    readonly code: string;
}

export function keyboardShortcutMatch(ks: TKeyboardShortcut, e: IKeyboardEvent): boolean {
    // Shortcuts use the physical key code, independent of the character produced by the layout.
    return ks.key === e.code && !!ks.alt === !!e.altKey && !!ks.control === !!e.ctrlKey &&
        !!ks.meta === !!e.metaKey && !!ks.shift === !!e.shiftKey;
}

export const navigationKeys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"];
export const activationKeys = ["Space", "Enter", "Return"];

export function isInputKey(code: string, elementName: string, attributes: Record<string, string>) {
    const type = (elementName === "INPUT" && attributes.type) || attributes["data-input-type"];
    return type === "search" || type === "text" || type === "password" ||
        (type === "range" || type === "radio") && navigationKeys.includes(code) ||
        (type === "checkbox" || type === "file") && activationKeys.includes(code) ||
        attributes.contenteditable === "true" || elementName === "TEXTAREA";
}
