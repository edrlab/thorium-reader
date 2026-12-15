// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, rename, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { httpGet } from "readium-desktop/main/network/http";

export class ProfileTimeoutError extends Error {}

export async function transferProfile(
    source: string,
    destination: string,
    { signal, onProgress }: { signal: AbortSignal; onProgress: () => void },
    version?: string,
): Promise<number | undefined> {
    signal.throwIfAborted();
    const remote = /^https?:\/\//i.test(source);
    if (version && !remote) throw new Error("Profile updates require an HTTP(S) URL");
    if (!remote && !(await stat(source)).isFile()) throw new Error("Expected a profile file");
    signal.throwIfAborted();

    // Keep partial files invisible to the .thorium watcher until the writer has closed.
    const temporary = join(dirname(destination), `${randomUUID()}.part`);
    const file = await open(temporary, "wx");
    let published = false;
    try {
        signal.throwIfAborted();
        let input: NodeJS.ReadableStream;
        if (remote) {
            const response = await httpGet(source, version
                ? { headers: { "If-None-Match": version }, signal, omitSession: true }
                : { signal });
            if (!response.isSuccess || response.statusCode !== 200 || !response.body) {
                if (response.body instanceof Readable) response.body.destroy();
                signal.throwIfAborted();
                if (version && response.statusCode === 304) return undefined;
                if (response.isTimeout) throw new ProfileTimeoutError("Profile download timed out");
                throw new Error(response.statusMessage || `Profile download failed (HTTP ${response.statusCode})`);
            }
            input = response.body;
        } else {
            input = createReadStream(source);
        }

        const output = file.createWriteStream();
        input.on("data", (chunk: Buffer) => {
            if (chunk.length) onProgress();
        });
        await pipeline(input, output, { signal });
        if (!output.bytesWritten) throw new Error("Empty profile package");
        signal.throwIfAborted();
        await rename(temporary, destination);
        published = true;
        return output.bytesWritten;
    } finally {
        if (!published) {
            await file.close();
            await unlink(temporary);
        }
    }
}
