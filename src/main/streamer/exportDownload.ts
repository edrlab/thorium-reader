// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { DownloadItem, Event, IpcMainEvent, WebFrameMain } from "electron";
import { exportDownloadChannel, ExportDownloadState } from "readium-desktop/common/ipc/exportDownload";
import { URL_HOST_COMMON, URL_PROTOCOL_FILEX } from "readium-desktop/common/streamerProtocol";

const exportPrefix = `blob:${URL_PROTOCOL_FILEX}://${URL_HOST_COMMON}/`;

// Windows otherwise uses the object URL, including its random UUID, as the native dialog title.
export function labelExportDialog(
    item: Pick<DownloadItem, "getURL" | "getFilename" | "getSaveDialogOptions" | "setSaveDialogOptions">,
    saveLabel: string,
) {
    if (!item.getURL().startsWith(exportPrefix)) return;
    const options = item.getSaveDialogOptions();
    if (options.title) return;
    const filename = item.getFilename();
    item.setSaveDialogOptions({ ...options, title: filename ? `${saveLabel} — ${filename}` : saveLabel });
}

export function trackExportDownload(
    event: Pick<Event, "defaultPrevented">,
    item: Pick<DownloadItem, "getURL" | "getState" | "cancel" | "once" | "on">,
    frame: Pick<WebFrameMain, "isDestroyed" | "detached" | "send" | "ipc"> | null,
) {
    const url = item.getURL();
    if (!frame || !url.startsWith(exportPrefix) || frame.isDestroyed() || frame.detached) return;
    const channel = exportDownloadChannel(url);
    const ipc = frame.ipc;
    let finished = false;
    const onCancel = (request: IpcMainEvent, command: unknown) => {
        if (command !== "cancel" || finished || frame.isDestroyed() || frame.detached || request.senderFrame !== frame) return;
        ipc.removeListener(channel, onCancel);
        if (item.getState() === "progressing") item.cancel();
    };
    const notify = (state: ExportDownloadState) => {
        if (finished) return;
        finished = state !== "started";
        if (finished) ipc.removeListener(channel, onCancel);
        if (frame.isDestroyed() || frame.detached) return;
        if (!finished) ipc.on(channel, onCancel);
        frame.send(channel, state);
    };
    item.once("done", (_event, state) => notify(state));
    item.on("updated", (_event, state) => {
        // A resumable interruption does not emit "done". Local blob exports have no resume UI.
        if (state === "interrupted") notify(state);
    });
    // A later will-download listener can prevent the download without a "done" event.
    queueMicrotask(() => notify(event.defaultPrevented ? "cancelled" : "started"));
}
