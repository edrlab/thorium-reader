// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { ipcRenderer } from "electron";
import { buffers, eventChannel } from "redux-saga";
import { exportDownloadChannel, ExportDownloadResult, ExportDownloadState } from "readium-desktop/common/ipc/exportDownload";

export function exportDownloadEvents(url: string) {
    const channel = exportDownloadChannel(url);
    return eventChannel<ExportDownloadResult>((emit) => {
        // A blocked anchor may never reach Electron. Do not time out an open native save dialog.
        const startup = setTimeout(() => emit("interrupted"), 15000);
        let active = false;
        const onState = (_event: Electron.IpcRendererEvent, state: ExportDownloadState) => {
            clearTimeout(startup);
            active = state === "started";
            if (state !== "started") emit(state);
        };
        const onHide = () => emit("cancelled");
        window.addEventListener("pagehide", onHide);
        ipcRenderer.on(channel, onState);
        return () => {
            clearTimeout(startup);
            window.removeEventListener("pagehide", onHide);
            ipcRenderer.removeListener(channel, onState);
            // The saga also closes this channel when a pending export form is dismissed.
            if (active) ipcRenderer.send(channel, "cancel");
        };
    }, buffers.sliding(1));
}
