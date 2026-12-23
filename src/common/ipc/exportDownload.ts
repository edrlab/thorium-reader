// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

export type ExportDownloadResult = "completed" | "cancelled" | "interrupted";
export type ExportDownloadState = "started" | ExportDownloadResult;

export const exportDownloadChannel = (blobUrl: string) => `EXPORT_DOWNLOAD:${blobUrl}`;
