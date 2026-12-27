// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { R2_EVENT_CARET_BROWSING } from "../common/events";
import { READIUM2_ELECTRON_HTTP_PROTOCOL } from "../common/sessions";

export function installCaretBrowsing(reader: Electron.WebContents) {
    let enabled = false;
    const publications = new Set<Electron.WebContents>();

    const apply = (guest: Electron.WebContents) => {
        guest.caretBrowsingEnabled = enabled;
        guest.send(R2_EVENT_CARET_BROWSING, enabled);
    };

    reader.on("did-attach-webview", (_event, guest) => {
        guest.on("dom-ready", () => {
            if (!guest.getURL().startsWith(READIUM2_ELECTRON_HTTP_PROTOCOL + "://")) {
                if (publications.delete(guest) && enabled) {
                    guest.caretBrowsingEnabled = false;
                }
                return;
            }
            publications.add(guest);
            // A new spine document has a fresh preload even if Electron reused the guest.
            if (enabled) {
                apply(guest);
            }
        });
        guest.once("destroyed", () => publications.delete(guest));
    });

    reader.ipc.handle(R2_EVENT_CARET_BROWSING, (event) => {
        if (event.senderFrame !== reader.mainFrame || !publications.size) {
            return undefined;
        }
        enabled = !enabled;
        publications.forEach(apply);
        return enabled;
    });
}
