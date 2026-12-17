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
import { setTimeout as pause } from "node:timers/promises";
import { httpGet } from "readium-desktop/main/network/http";
import { _APP_VERSION } from "readium-desktop/preprocessor-directives";
import { isProfileDirectory, profileLockDelay } from "./filesystem";

export class ProfileTimeoutError extends Error {}
export class ProfileNetworkError extends Error {}

export interface ProfileValidators {
    etag?: string;
    lastModified?: string;
}

export type ProfileTransferResult =
    | { status: "downloaded"; size: number; validators?: ProfileValidators }
    | { status: "unchanged"; validators?: ProfileValidators };

function profileValidators(etag?: string, lastModified?: string, responseDate?: string): ProfileValidators | undefined {
    if (etag && /^(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag)) return { etag };
    const date = Date.parse(responseDate);
    if (lastModified && Date.parse(lastModified) <= (Number.isFinite(date) ? date : Date.now()) &&
        new Date(lastModified).toUTCString() === lastModified) {
        return { lastModified };
    }
    return undefined;
}

async function fetchProfile(source: string, signal: AbortSignal, validators?: ProfileValidators) {
    const condition = validators && profileValidators(validators.etag, validators.lastModified);
    let url = new URL(source);
    if (!validators && url.protocol !== "https:") throw new Error("Remote profile imports require HTTPS");
    url.searchParams.set("thoriumdesktop", _APP_VERSION);
    for (let redirects = 0; redirects <= 20; redirects++) {
        signal.throwIfAborted();
        if (url.username || url.password) throw new Error("Profile URLs cannot include credentials");
        const headers: Record<string, string> = {};
        // A validator belongs only to the original self URL, even for same-origin redirects.
        if (!redirects && condition) {
            if (condition.etag) headers["If-None-Match"] = condition.etag;
            else headers["If-Modified-Since"] = condition.lastModified;
        }
        const result = await httpGet(url.href, { signal, omitSession: true, redirect: "manual", parseProblemDetails: false, headers });
        if (![301, 302, 303, 307, 308].includes(result.statusCode)) {
            const direct = !redirects && (!result.responseUrl || result.responseUrl === url.href);
            return { result, direct, condition };
        }
        if (result.body instanceof Readable) result.body.destroy();
        const location = result.response?.headers?.get("location");
        if (!location) throw new Error("Missing profile redirect location");
        const next = new URL(location, url);
        // HTTP self links may upgrade to HTTPS. Never follow a downgrade.
        if (next.protocol !== url.protocol && next.protocol !== "https:") throw new Error("Invalid profile redirect");
        url = next;
    }
    throw new Error("Too many profile redirects");
}

export async function transferProfile(
    source: string,
    destination: string,
    { signal, onProgress }: { signal: AbortSignal; onProgress: () => void },
    // Omit for imports. An unconditional self-update passes {}.
    validators?: ProfileValidators,
): Promise<ProfileTransferResult> {
    signal.throwIfAborted();
    const remote = /^https?:\/\//i.test(source);
    if (validators && !remote) throw new Error("Profile updates require an HTTP(S) URL");
    if (!remote && !(await stat(source)).isFile()) throw new Error("Expected a profile file");
    signal.throwIfAborted();

    // Keep partial files invisible to the .thorium watcher until the writer has closed.
    const folder = dirname(destination);
    if (!isProfileDirectory(folder)) throw new Error("Expected a regular staging directory");
    const temporary = join(folder, `${randomUUID()}.part`);
    const file = await open(temporary, "wx");
    let published = false;
    try {
        signal.throwIfAborted();
        let input: NodeJS.ReadableStream;
        let received: ProfileValidators | undefined;
        if (remote) {
            const { result: response, direct, condition } = await fetchProfile(source, signal, validators);
            const headers = response.response?.headers;
            const etag = headers?.get("etag");
            // The session keeps a single validator per installation. Language and other variants can change.
            const vary = headers?.get("vary");
            const reusable = !vary || vary.split(",").every((name) => name.trim().toLowerCase() === "accept-encoding");
            if (!response.isSuccess || response.statusCode !== 200 || !response.body) {
                if (response.body instanceof Readable) response.body.destroy();
                signal.throwIfAborted();
                if (direct && condition && response.statusCode === 304) {
                    if (condition.etag && typeof etag === "string" && etag.replace(/^W\//, "") !== condition.etag.replace(/^W\//, "")) {
                        throw new Error("Profile HTTP 304 returned a different ETag");
                    }
                    return { status: "unchanged", validators: reusable ? condition : undefined };
                }
                if (response.isTimeout) throw new ProfileTimeoutError("Profile download timed out");
                if (response.isNetworkError || response.statusCode === 408 || response.statusCode === 429 ||
                    (response.statusCode >= 500 && response.statusCode < 600)) {
                    throw new ProfileNetworkError("Profile download unavailable");
                }
                throw new Error(response.statusMessage || `Profile download failed (HTTP ${response.statusCode})`);
            }
            if (validators && direct && reusable) {
                received = profileValidators(etag, headers?.get("last-modified"), headers?.get("date"));
            }
            input = response.body;
        } else {
            input = createReadStream(source);
        }

        const output = file.createWriteStream();
        input.on("data", (chunk: Buffer) => {
            if (chunk.length) onProgress();
        });
        let readFailed = false;
        input.once("error", () => { readFailed = !output.destroyed; });
        try {
            await pipeline(input, output, { signal });
        } catch (error) {
            signal.throwIfAborted();
            if (remote && (readFailed || (error as NodeJS.ErrnoException).code === "ERR_STREAM_PREMATURE_CLOSE")) {
                throw new ProfileNetworkError("Profile response interrupted", { cause: error });
            }
            throw error;
        }
        if (!output.bytesWritten) throw new Error("Empty profile package");
        for (let attempt = 0; ; attempt++) {
            signal.throwIfAborted();
            if (!isProfileDirectory(folder)) throw new Error("Profile directory changed during transfer");
            try {
                await rename(temporary, destination);
                break;
            } catch (error) {
                const delay = profileLockDelay(error, attempt);
                if (!delay) throw error;
                await pause(delay, undefined, { signal });
            }
        }
        published = true;
        return { status: "downloaded", size: output.bytesWritten, validators: received };
    } finally {
        if (!published) {
            await file.close();
            if (isProfileDirectory(folder)) await unlink(temporary);
        }
    }
}
