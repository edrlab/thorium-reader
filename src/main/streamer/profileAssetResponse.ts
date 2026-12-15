// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import type { ProtocolResponse } from "electron";
import * as mime from "mime-types";
import { parseRangeHeader } from "@r2-utils-js/_utils/http/RangeUtils";
import { bufferToStream } from "@r2-utils-js/_utils/stream/BufferUtils";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import { getVerifiedProfileAssetSize, readProfileAsset, resolveProfileAsset } from "../customization/provisioning";

const debug = debug_("readium-desktop:main#streamerNoHttp");

export async function profileAssetResponse(
    profiles: readonly ICustomizationProfileProvisioned[],
    url: string,
    headers: Record<string, string>,
    isHead: boolean,
    rangeHeader?: string,
): Promise<ProtocolResponse> {
    headers["Cache-Control"] = "no-store";
    headers["X-Content-Type-Options"] = "nosniff";
    const request = resolveProfileAsset(url, profiles);
    if (!request?.profile) return { headers, statusCode: 404 };
    const { profile, entry: pathInZip } = request;
    let asset: Buffer | number | undefined;
    try {
        // HEAD uses the byte count authenticated during provisioning without reopening the ZIP.
        asset = isHead ? getVerifiedProfileAssetSize(profile, pathInZip) : await readProfileAsset(profile, pathInZip);
    } catch (error) {
        debug("Cannot read verified profile asset", error);
    }
    if (asset === undefined) {
        return { headers, statusCode: 404 };
    }

    headers["Content-Type"] = mime.lookup(pathInZip) || "application/octet-stream";
    headers["Accept-Ranges"] = "bytes";
    if (typeof asset === "number") {
        headers["Content-Length"] = String(asset);
        return { headers, statusCode: 200 };
    }

    const ranges = parseRangeHeader(rangeHeader);
    if (ranges.length) {
        const range = ranges[0];
        const begin = range.begin < 0 ? Math.max(asset.length - range.end, 0) : range.begin;
        const end = range.begin < 0 || range.end < 0 ? asset.length - 1 : Math.min(range.end, asset.length - 1);
        if (ranges.length > 1 || !Number.isInteger(begin) || !Number.isInteger(end) || begin > end) {
            headers["Content-Range"] = `bytes */${asset.length}`;
            return { headers, statusCode: 416 };
        }
        headers["Content-Range"] = `bytes ${begin}-${end}/${asset.length}`;
        asset = asset.subarray(begin, end + 1);
    }

    headers["Content-Length"] = String(asset.length);
    return {
        data: bufferToStream(asset),
        headers,
        statusCode: ranges.length ? 206 : 200,
    };
}
