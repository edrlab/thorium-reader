// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { ProtocolRequest, ProtocolResponse } from "electron";
import { Readable } from "node:stream";
import type { Publication } from "@r2-shared-js/models/publication";
import type { Link } from "@r2-shared-js/models/publication-link";
import { Transformers } from "@r2-shared-js/transform/transformer";
import type { IRange } from "@r2-utils-js/_utils/http/RangeUtils";
import type { IStreamAndLength } from "@r2-utils-js/_utils/zip/zip";

function resolveByteRange(header: string | undefined, length: number): IRange | "unsatisfiable" | undefined {
    if (!header || !/^bytes=/i.test(header)) {
        return undefined;
    }

    // Only a single byte range is supported. Reject malformed or multipart requests.
    const match = /^bytes=[ \t]*(\d*)-(\d*)$/i.exec(header);
    if (!match) {
        return "unsatisfiable";
    }
    const [, first, last] = match;
    if (!first) {
        const suffix = Number(last);
        if (!suffix) return "unsatisfiable";
        // A nonzero suffix is satisfiable even for an empty resource (RFC 9110 §14.1.2).
        return length ? { begin: Math.max(0, length - suffix), end: length - 1 } : undefined;
    }
    const begin = Number(first);
    const end = last ? Math.min(Number(last), length - 1) : length - 1;
    return begin > end ? "unsatisfiable" : { begin, end };
}

async function* readRange(source: Readable, { begin, end }: IRange) {
    let offset = 0;
    for await (const chunk of source) {
        const next = offset + chunk.length;
        if (next > begin) {
            yield chunk.subarray(Math.max(0, begin - offset), end - offset + 1);
        }
        if (next > end) return;
        offset = next;
    }
    throw new Error("Publication stream ended before the requested byte range was complete");
}

export async function publicationAssetResponse(
    publication: Publication,
    link: Link | undefined,
    entry: IStreamAndLength,
    request: Pick<ProtocolRequest, "method" | "url" | "headers">,
    headers: Record<string, string>,
    sessionInfo?: string,
): Promise<ProtocolResponse> {
    // Decryption, decompression and HTML rewriting must all see the complete entry.
    // Only the final stream has the byte offsets advertised to the client.
    const asset = link
        ? await Transformers.tryStream(publication, link, request.url, entry, false, 0, -1, sessionInfo)
        : entry;
    const { length } = asset;
    const source = asset.stream as Readable;
    const method = request.method.toUpperCase();
    const range = method === "GET" ? resolveByteRange(request.headers.range || request.headers.Range, length) : undefined;

    headers["Accept-Ranges"] = "bytes";
    headers["X-Content-Type-Options"] = "nosniff";
    if (!range) {
        headers["Cache-Control"] = "public,max-age=86400";
        headers["Content-Length"] = String(length);
        if (method === "HEAD") {
            source.destroy();
            return { headers, statusCode: 200 };
        }
        return { headers, statusCode: 200, data: source };
    }

    headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
    headers.Pragma = "no-cache";
    headers.Expires = "0";
    if (range === "unsatisfiable") {
        source.destroy();
        headers["Content-Range"] = `bytes */${length}`;
        headers["Content-Length"] = "0";
        return { headers, statusCode: 416 };
    }

    const { begin, end } = range;
    headers["Content-Range"] = `bytes ${begin}-${end}/${length}`;
    headers["Content-Length"] = String(end - begin + 1);
    const data = Readable.from(readRange(source, range), { objectMode: false });
    return { headers, statusCode: 206, data };
}
