// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { app } from "electron";

export function observeScreenReaderSupport(onChange: (detected: boolean) => void, monitorFeatures = process.platform === "win32") {
    let previous: boolean | undefined;
    let pending: ReturnType<typeof setTimeout>;

    const check = (enabled: boolean) => {
        const detected = enabled && app.getAccessibilitySupportFeatures().includes("screenReader");
        const changed = previous !== undefined && previous !== detected;
        previous = detected;
        if (changed) {
            onChange(detected);
        }
        return detected;
    };

    // Chromium can expose the screenReader feature after general accessibility
    // support turns on, without another accessibility-support-changed event.
    // Recheck during startup without requiring the user to switch windows.
    // On Windows a reader can also start or stop while Chromium keeps general
    // accessibility active. Watch for silent feature changes after startup.
    const refresh = (enabled = app.accessibilitySupportEnabled, delay = 1000): boolean => {
        clearTimeout(pending);
        const detected = check(enabled);
        if (!detected && delay <= 8000) {
            pending = setTimeout(() => refresh(app.accessibilitySupportEnabled, delay * 2), delay);
        } else if (monitorFeatures) {
            pending = setTimeout(() => refresh(app.accessibilitySupportEnabled, 16000), 5000);
        }
        return detected;
    };

    app.on("accessibility-support-changed", (_e, enabled) => refresh(enabled));
    app.on("browser-window-focus", () => refresh());
    app.once("will-quit", () => clearTimeout(pending));
    return () => refresh();
}
