// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { URL_HOST_COMMON, URL_PATH_PREFIX_CUSTOMPROFILEZIP, URL_PROTOCOL_THORIUMHTTPS } from "readium-desktop/common/streamerProtocol";

const profileRoot = `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_CUSTOMPROFILEZIP}/`;
const prefix = profileRoot + "v2/";

export function profileBaseUrl(id: string, revision: string): string {
    return `${prefix}${Buffer.from(id).toString("base64url")}/${revision}/`;
}

export function profileAssetUrl(baseUrl: string, entry: string): string {
    return baseUrl + Buffer.from(entry).toString("base64url");
}

export function parseProfileAssetUrl(url: string) {
    if (!url.startsWith(prefix)) return undefined;
    const raw = url.split(/[?#]/, 1)[0];
    const parts = raw.slice(prefix.length).split("/");
    const [identifier, revision, path] = parts;
    if (parts.length !== 3 || !identifier || !path || !/^[0-9a-f]{64}$/.test(revision)) return undefined;
    const id = Buffer.from(identifier, "base64url").toString();
    const entry = Buffer.from(path, "base64url").toString();
    // Buffer tolerates invalid input. Require canonical unpadded UTF-8 segments.
    if (profileAssetUrl(profileBaseUrl(id, revision), entry) !== raw) return undefined;
    return { id, revision, entry };
}

// For comparing persisted book metadata only. Resource reads must always use parseProfileAssetUrl.
export function storedProfileAssetIdentity(url: string): { id: string; entry: string } | undefined {
    if (!url?.startsWith(profileRoot)) return undefined;
    if (url.startsWith(prefix)) return parseProfileAssetUrl(url);
    const parts = url.slice(profileRoot.length).split("/");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return undefined;
    try {
        const [id, entry] = parts.map((part) => Buffer.from(decodeURIComponent(part), "base64").toString());
        const legacy = [id, entry].map((value) => encodeURIComponent(Buffer.from(value).toString("base64"))).join("/");
        return profileRoot + legacy === url ? { id, entry } : undefined;
    } catch {
        return undefined;
    }
}
