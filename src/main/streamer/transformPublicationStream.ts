// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { Readable } from "node:stream";
import { Transformers } from "@r2-shared-js/transform/transformer";
import { byteRange, IStreamAndLength } from "@r2-utils-js/_utils/zip/zip";

export async function transformPublicationStream(
    ...args: Parameters<typeof Transformers.tryStream>
): Promise<IStreamAndLength> {
    const [, link, , stream, isPartialByteRangeRequest, begin, end] = args;
    const source = stream.stream;
    const releaseSource = () => {
        if (source instanceof Readable && !source.destroyed) source.destroy();
    };
    let transformed: IStreamAndLength;
    try {
        transformed = await Transformers.tryStream(...args);
    } finally {
        if (!transformed) releaseSource();
    }
    if (transformed && transformed.stream !== source) {
        transformed.stream.once("close", releaseSource);
    }

    // Encryption metadata makes the protocol handler open the full ZIP entry.
    // Access-restriction metadata can have no matching transformer, leaving that
    // full stream unchanged. Slice it before advertising a partial response.
    // Streams returned by a transformer already have their requested range.
    if (transformed === stream && isPartialByteRangeRequest && link.Properties?.Encrypted) {
        return byteRange(stream, begin, end);
    }

    return transformed;
}
