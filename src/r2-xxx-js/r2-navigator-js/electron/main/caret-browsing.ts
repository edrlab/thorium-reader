// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { R2_EVENT_CARET_BROWSING } from "../common/events";
import { READIUM2_ELECTRON_HTTP_PROTOCOL } from "../common/sessions";

// The reader window owns the mode across chapter changes. Each EPUB document owns its DOM Selection.
//
//   Reader shortcut (F7) --invoke--> main process (per-window state)
//                                      |-- left guest WebContents
//                                      +-- right guest WebContents (two-page fixed layout)
//
// Each guest has its own Electron setting. The flag lets Chromium navigate read-only
// text. The IPC message tells the preload when to leave arrow keys to Chromium and
// follow the caret across pages.
export function installCaretBrowsing(readerBrowserWindowWebContents: Electron.WebContents) {
    let enabled = false;
    const publicationWebContents = new Set<Electron.WebContents>();

    const apply = (guest: Electron.WebContents) => {
        guest.caretBrowsingEnabled = enabled;
        guest.send(R2_EVENT_CARET_BROWSING, enabled);
    };

    readerBrowserWindowWebContents.on("did-attach-webview", (_event, guest) => {
        guest.on("dom-ready", () => {
            if (!guest.getURL().startsWith(READIUM2_ELECTRON_HTTP_PROTOCOL + "://")) {
                if (publicationWebContents.delete(guest) && enabled) {
                    guest.caretBrowsingEnabled = false;
                }
                return;
            }
            publicationWebContents.add(guest);
            // A new spine document has a fresh preload even if Electron reused the guest.
            if (enabled) {
                apply(guest);
            }
        });
        guest.once("destroyed", () => publicationWebContents.delete(guest));
    });

    readerBrowserWindowWebContents.ipc.handle(R2_EVENT_CARET_BROWSING, (event) => {
        if (event.senderFrame !== readerBrowserWindowWebContents.mainFrame || !publicationWebContents.size) {
            return undefined;
        }
        enabled = !enabled;
        publicationWebContents.forEach(apply);
        return enabled;
    });
}
