// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { PassThrough, pipeline, Readable } from "node:stream";
import { Publication } from "@r2-shared-js/models/publication";
import { Link } from "@r2-shared-js/models/publication-link";
import { Transformers } from "@r2-shared-js/transform/transformer";
import { IStreamAndLength } from "@r2-utils-js/_utils/zip/zip";

const debug = debug_("readium-desktop:main#streamerNoHttp");

export function discardStream(stream: NodeJS.ReadableStream) {
    if (stream instanceof Readable && !stream.destroyed) {
        // A pending file open can still fail after destroy() on a bodyless response.
        stream.once("error", (err) => debug("Discarded stream error", err));
        stream.destroy();
    }
}

interface IByteRange {
    begin: number;
    end: number;
}

export interface IPublicationResponse {
    statusCode: 200 | 206 | 416;
    contentRange?: string;
    length: number;
    data?: NodeJS.ReadableStream;
}

function resolveRange(header: string | undefined, length: number): IByteRange | "unsatisfiable" | undefined {
    // Ignore unsupported units, malformed fields and multipart requests.
    const match = header && /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
    if (!match || (!match[1] && !match[2])) return undefined;
    const begin = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), length - 1) : length - 1;
    return begin > end ? "unsatisfiable" : { begin, end };
}

async function* sliceBytes(stream: AsyncIterable<Buffer | string>, range: IByteRange) {
    let offset = 0;
    for await (const chunk of stream) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const start = Math.max(0, range.begin - offset);
        const stop = Math.min(bytes.length, range.end + 1 - offset);
        if (start < stop) yield bytes.subarray(start, stop);
        offset += bytes.length;
        if (offset > range.end) return;
    }
    throw new Error("Publication stream ended before the requested range");
}

export async function transformPublicationStream(
    publication: Publication,
    link: Link | undefined,
    url: string,
    source: IStreamAndLength,
    rangeHeader: string | undefined,
    sessionInfo: string | undefined,
): Promise<IPublicationResponse> {
    // Ranges address the final bytes after decryption, inflation and document injection.
    const result = link ? await Transformers.tryStream(publication, link, url, source,
        false, 0, -1, sessionInfo) : source;
    if (!result) throw new Error("Publication stream transformation failed");
    if (result.stream !== source.stream) {
        result.stream.once("close", () => discardStream(source.stream));
    }

    const range = resolveRange(rangeHeader, result.length);
    if (range === "unsatisfiable") {
        discardStream(result.stream);
        return { statusCode: 416, contentRange: `bytes */${result.length}`, length: 0 };
    }
    if (!range) return { statusCode: 200, length: result.length, data: result.stream };

    const data = new PassThrough();
    // Interrupt a pending iterator read even if no bytes in the range have arrived yet.
    data.once("close", () => discardStream(result.stream));
    pipeline(result.stream, (stream) => sliceBytes(stream, range), data, (err) => {
        if (err) debug("Publication range stream closed", err);
    });
    return {
        statusCode: 206,
        contentRange: `bytes ${range.begin}-${range.end}/${result.length}`,
        length: range.end - range.begin + 1,
        data,
    };
}
