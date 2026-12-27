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
        let dismissed = false;
        let active = false;
        const onState = (_event: Electron.IpcRendererEvent, state: ExportDownloadState) => {
            clearTimeout(startup);
            active = state === "started";
            if (dismissed || !active) release();
            if (!dismissed && state !== "started") emit(state);
        };
        const release = () => {
            ipcRenderer.removeListener(channel, onState);
            if (active) ipcRenderer.send(channel, "cancel");
        };
        // A blocked anchor may never reach Electron. Do not time out an open native save dialog.
        const startup = setTimeout(() => {
            release();
            if (!dismissed) emit("interrupted");
        }, 15000);
        const onHide = () => emit("cancelled");
        window.addEventListener("pagehide", onHide);
        ipcRenderer.on(channel, onState);
        return () => {
            dismissed = true;
            window.removeEventListener("pagehide", onHide);
            // Electron registers cancellation just before sending "started". If the
            // form closed first, listen for that reply until the original deadline.
            if (active) release();
        };
    }, buffers.sliding(1));
}
