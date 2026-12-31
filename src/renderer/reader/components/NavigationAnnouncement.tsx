// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import { VisuallyHidden } from "react-aria-components";
import type { I18nFunction } from "readium-desktop/common/services/translator";

export const SELECTION_ANNOUNCEMENT_MAX_CHARACTERS = 120;

// Quote short selections. For longer ones, announce the character count instead:
// a truncated quote stays identical while the selection grows or shrinks past the
// limit, so the live region would never update. The count changes on every
// extension or reduction. Count grapheme clusters, so a combining accent, a
// flag or a ZWJ emoji sequence counts as one character.
const graphemeSegmenter = typeof Intl.Segmenter === "function" ?
    new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;

export function formatSelectionAnnouncement(selected: string | undefined, __: I18nFunction): string | undefined {
    if (!selected) {
        return undefined;
    }
    let count = 0;
    for (const _character of graphemeSegmenter ? graphemeSegmenter.segment(selected) : selected) {
        count++;
    }
    return count > SELECTION_ANNOUNCEMENT_MAX_CHARACTERS ?
        __("reader.navigation.selectedTextCount", { count }) :
        __("reader.navigation.selectedText", { text: selected });
}

export interface NavigationAnnouncementHandle {
    announce: (message: string) => void;
}

export const NavigationAnnouncement = React.forwardRef<NavigationAnnouncementHandle, { enabled: boolean; selection?: string }>(
    function NavigationAnnouncement({ enabled, selection }, ref) {
        const [message, setMessage] = React.useState("");
        const timer = React.useRef<number | undefined>(undefined);

        React.useEffect(() => {
            if (!enabled) setMessage("");

            return () => window.clearTimeout(timer.current);
        }, [enabled]);

        React.useImperativeHandle(ref, () => ({
            announce: (nextMessage) => {
                if (!enabled) return;
                window.clearTimeout(timer.current);
                // Clear before the debounce so identical navigation messages produce
                // another live-region update, without creating notification cards.
                setMessage("");
                timer.current = window.setTimeout(() => {
                    timer.current = undefined;
                    setMessage(nextMessage);
                }, 400);
            },
        }), [enabled]);

        // role="status" aria-live="polite"
        // role="alert" aria-live="assertive"
        return (
            <VisuallyHidden>
                <span aria-live="polite" aria-atomic="true">{enabled && selection}</span>
                <div
                    role="alert"
                    aria-live="assertive"
                    aria-relevant="all"
                    aria-atomic="true">{message}</div>
            </VisuallyHidden>
        );
    },
);
