// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { ICaretBrowsingShortcut, R2_EVENT_CARET_BROWSING, R2_EVENT_CARET_BROWSING_SHORTCUT } from "../common/events";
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
    let shortcut: ICaretBrowsingShortcut | undefined;
    const publicationWebContents = new Set<Electron.WebContents>();

    const apply = (guest: Electron.WebContents) => {
        guest.caretBrowsingEnabled = enabled;
        guest.send(R2_EVENT_CARET_BROWSING, enabled, shortcut);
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
            // Send the shortcut even while disabled, so a remapped toggle key
            // is recognised at keydown before it can move the caret.
            if (enabled || shortcut) {
                apply(guest);
            }
        });
        guest.once("destroyed", () => publicationWebContents.delete(guest));
    });

    readerBrowserWindowWebContents.ipc.handle(R2_EVENT_CARET_BROWSING, (event, toggleShortcut?: ICaretBrowsingShortcut) => {
        if (event.senderFrame !== readerBrowserWindowWebContents.mainFrame || !publicationWebContents.size) {
            return undefined;
        }
        if (toggleShortcut) {
            shortcut = toggleShortcut;
        }
        enabled = !enabled;
        publicationWebContents.forEach(apply);
        return enabled;
    });

    readerBrowserWindowWebContents.ipc.handle(R2_EVENT_CARET_BROWSING_SHORTCUT, (event, toggleShortcut: ICaretBrowsingShortcut) => {
        if (event.senderFrame !== readerBrowserWindowWebContents.mainFrame) {
            return undefined;
        }
        shortcut = toggleShortcut;
        publicationWebContents.forEach(apply);
        return undefined;
    });
}
