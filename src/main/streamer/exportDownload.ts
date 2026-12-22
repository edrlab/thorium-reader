// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { DownloadItem } from "electron";
import { URL_HOST_COMMON, URL_PROTOCOL_FILEX } from "readium-desktop/common/streamerProtocol";

// Windows otherwise uses the object URL, including its random UUID, as the native dialog title.
export function labelExportDialog(
    item: Pick<DownloadItem, "getURL" | "getFilename" | "getSaveDialogOptions" | "setSaveDialogOptions">,
    saveLabel: string,
) {
    if (!item.getURL().startsWith(`blob:${URL_PROTOCOL_FILEX}://${URL_HOST_COMMON}/`)) return;
    const options = item.getSaveDialogOptions();
    if (options.title) return;
    const filename = item.getFilename();
    item.setSaveDialogOptions({ ...options, title: filename ? `${saveLabel} — ${filename}` : saveLabel });
}
