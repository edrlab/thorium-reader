// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import Ajv from "ajv";
import addFormats from "ajv-formats";
import { createHash, verify } from "node:crypto";
import { posix } from "node:path";
import { addAbortSignal } from "node:stream";
import { buffer } from "node:stream/consumers";
import { crc32 } from "node:zlib";
import * as yauzl from "yauzl";

import type { ICustomizationManifest } from "readium-desktop/common/readium/customization/manifest";
import {
    customizationManifestJsonSchemaMinimal, profileContentHashAlgorithm,
} from "readium-desktop/common/readium/customization/profile.schema";

export const profileSignatureAlgorithm = "https://www.w3.org/2008/xmlsec/namespaces.html#ECKeyValue";
const ajv = new Ajv({ allErrors: true });
addFormats(ajv);
const validate = ajv.compile<ICustomizationManifest>(customizationManifestJsonSchemaMinimal);

export function validateProfileManifest(data: unknown): ICustomizationManifest {
    if (!validate(data)) {
        const invalidAlgorithm = validate.errors.some((error) =>
            error.instancePath === "/contentHashAlgorithm" || error.params.missingProperty === "contentHashAlgorithm");
        const hint = invalidAlgorithm
            ? `. Expected contentHashAlgorithm "${profileContentHashAlgorithm}". Repack and sign from trusted sources.`
            : "";
        throw new Error(`Invalid manifest.json: ${ajv.errorsText(validate.errors)}${hint}`);
    }
    if (data.version !== 1) {
        throw new Error("Unsupported manifest version: expected 1");
    }
    return data;
}

export function profileEntryName(name: string): string {
    const normalized = posix.normalize(name).normalize("NFC");
    if (normalized === "." || normalized === "./" || normalized.includes("\0") || yauzl.validateFileName(normalized)) {
        throw new Error(`Invalid profile entry name: ${name}`);
    }
    return normalized;
}

export interface IProfileVerificationOptions {
    onProgress?: () => void;
    signal?: AbortSignal;
}

export async function withProfileArchive<T>(
    file: string,
    read: (zip: yauzl.ZipFile, entries: ReadonlyMap<string, yauzl.Entry>) => Promise<T>,
    options?: IProfileVerificationOptions,
): Promise<T> {
    options?.signal?.throwIfAborted();
    const zip = await yauzl.openPromise(file, { autoClose: false, strictFileNames: true });
    try {
        options?.signal?.throwIfAborted();
        const entries = new Map<string, yauzl.Entry>();
        for await (const entry of zip.eachEntry()) {
            const name = profileEntryName(entry.fileName);
            if (entries.has(name)) {
                throw new Error(`Duplicate ZIP entry: ${name}`);
            }
            entries.set(name, entry);
            options?.onProgress?.();
            options?.signal?.throwIfAborted();
        }
        if (entries.get("manifest.json")?.fileName !== "manifest.json") {
            throw new Error("Archive has no root manifest.json");
        }
        return await read(zip, entries);
    } finally {
        zip.close();
    }
}

export interface IProfileResourceDigest {
    digest: Buffer;
    size: number;
}

export async function profileResourceDigest(stream: AsyncIterable<Buffer>, entry?: yauzl.Entry): Promise<IProfileResourceDigest> {
    const hash = createHash("sha256");
    let checksum = 0;
    let size = 0;
    for await (const chunk of stream) {
        hash.update(chunk);
        size += chunk.length;
        if (entry) checksum = crc32(chunk, checksum);
    }
    if (entry && checksum !== entry.crc32) {
        throw new Error(`ZIP resource CRC32 mismatch: ${entry.fileName}`);
    }
    return { digest: hash.digest(), size };
}

// sha256-v1 covers both the normalized entry names and the digests of the decompressed bytes.
export function profileContentHash(resources: ReadonlyMap<string, IProfileResourceDigest>): string {
    const hash = createHash("sha256");
    const records = Array.from(resources, ([name, { digest }]) => ({ name: Buffer.from(name), digest }));
    records.sort((a, b) => a.name.compare(b.name));
    // Length-prefixed UTF-8 names and fixed-width binary digests make record boundaries unambiguous.
    const length = Buffer.alloc(4);
    for (const record of records) {
        length.writeUInt32BE(record.name.length);
        hash.update(length).update(record.name).update(record.digest);
    }
    return hash.digest("hex");
}

export async function verifyProfileArchive(
    file: string, publicPem: string, allowUnsigned = false, options?: IProfileVerificationOptions,
) {
    return withProfileArchive(file, async (zip, entries) => {
        async function* readEntry(entry: yauzl.Entry) {
            options?.signal?.throwIfAborted();
            const stream = await zip.openReadStreamPromise(entry);
            if (options?.signal) addAbortSignal(options.signal, stream);
            for await (const chunk of stream) {
                options?.onProgress?.();
                yield chunk as Buffer;
            }
            options?.signal?.throwIfAborted();
        }

        const root = entries.get("manifest.json");
        if (root.uncompressedSize > 16 * 1024 * 1024) {
            throw new Error("manifest.json exceeds 16 MiB");
        }
        const bytes = await buffer(readEntry(root));
        if (crc32(bytes) !== root.crc32) {
            throw new Error("ZIP resource CRC32 mismatch: manifest.json");
        }
        const manifest = validateProfileManifest(JSON.parse(bytes.toString("utf8")));
        const signature = manifest.signature;
        const unsigned = allowUnsigned && signature === undefined;
        if (!unsigned) {
            if (!signature || typeof signature.value !== "string" || !/^(?:[a-f0-9]{2})+$/i.test(signature.value)) {
                throw new Error("Missing or invalid profile signature");
            }
            if (typeof signature.key !== "string" || signature.key.trim() !== publicPem.trim()) {
                throw new Error("Profile public key does not match the supplied public key");
            }
            if (signature.algorithm !== profileSignatureAlgorithm) {
                throw new Error("Unsupported profile signature algorithm");
            }
            const signed = Buffer.from(JSON.stringify({ ...manifest, signature: undefined }));
            if (!verify("sha256", signed, publicPem, Buffer.from(signature.value, "hex"))) {
                throw new Error("Invalid manifest signature");
            }
            if (typeof manifest.contentHash !== "string" || !/^[a-f0-9]{64}$/.test(manifest.contentHash)) {
                throw new Error("Expected a SHA-256 contentHash. Repack and sign the profile from trusted sources.");
            }
        }

        const digests = new Map<string, IProfileResourceDigest>();
        for (const [name, entry] of entries) {
            if (entry !== root) {
                digests.set(name, await profileResourceDigest(readEntry(entry), entry));
            }
        }
        if (!unsigned && manifest.contentHash !== profileContentHash(digests)) {
            throw new Error("Profile contentHash does not match archive resources");
        }
        // Pin the original manifest as well for subsequent reads from the archive.
        digests.set("manifest.json", { digest: createHash("sha256").update(bytes).digest(), size: bytes.length });
        return { manifest, digests };
    }, options);
}
