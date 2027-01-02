// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

// Keep in sync with the full-height dock in popoverDialog.scss.
export const COMPACT_PANEL_QUERY = "(width <= 600px), (height <= 400px)";

export function shouldCloseNavigation(docked: boolean, event: Pick<MouseEvent, "shiftKey" | "altKey">) {
    const modal = !docked || window.matchMedia?.(COMPACT_PANEL_QUERY)?.matches === true;
    return modal && !(event.shiftKey && event.altKey);
}
