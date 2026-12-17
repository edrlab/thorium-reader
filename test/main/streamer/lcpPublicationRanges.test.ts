import { describe, expect, it } from "@jest/globals";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { getDefaultHighWaterMark } from "node:stream";
import { buffer } from "node:stream/consumers";
import { deflateRawSync } from "node:zlib";
import { LCP } from "@r2-lcp-js/parser/epub/lcp";
import { TaJsonDeserialize } from "@r2-lcp-js/serializable";
import { Publication } from "@r2-shared-js/models/publication";
import { Link } from "@r2-shared-js/models/publication-link";
import { bufferToStream } from "@r2-utils-js/_utils/stream/BufferUtils";
import type { IStreamAndLength } from "@r2-utils-js/_utils/zip/zip";
import { publicationAssetResponse } from "readium-desktop/main/streamer/publicationAssetResponse";

function encryptedAsset(content: Buffer, compression: "none" | "deflate", native = false) {
    const key = randomBytes(32);
    const iv = randomBytes(16);
    const cipher = createCipheriv("aes-256-cbc", key, iv);
    const plain = compression === "deflate" ? deflateRawSync(content) : content;
    const encrypted = Buffer.concat([iv, cipher.update(plain), cipher.final()]);

    const publication = new Publication();
    const lcp = new LCP();
    publication.LCP = lcp;
    lcp.isNativeNodePlugin = () => native;
    if (native) {
        // Exercise Readium's lazy CryptoStream with Node standing in for the native block decryptor.
        lcp.isReady = () => true;
        lcp.decrypt = async (chunk) => {
            const decipher = createDecipheriv("aes-256-cbc", key, chunk.subarray(0, 16));
            decipher.setAutoPadding(false);
            return { buffer: Buffer.concat([decipher.update(chunk.subarray(16)), decipher.final()]), inflated: false };
        };
    } else {
        lcp.ContentKey = key;
    }

    const link = TaJsonDeserialize({
        href: "audio.mp4",
        type: "audio/mp4",
        properties: {
            encrypted: {
                scheme: "http://readium.org/2014/01/lcp",
                profile: "http://readium.org/lcp/basic-profile",
                algorithm: "http://www.w3.org/2001/04/xmlenc#aes256-cbc",
                compression,
                originalLength: compression === "deflate" ? content.length : undefined,
            },
        },
    }, Link);
    const open = (): IStreamAndLength => ({
        length: encrypted.length,
        stream: bufferToStream(encrypted),
        reset: async () => open(),
    });
    return (range?: string, method = "GET") => publicationAssetResponse(publication, link, open(), {
        method,
        url: "thoriumhttps://0.0.0.0/pub/book/audio.mp4",
        headers: range ? { Range: range } : {},
    }, {});
}

describe("LCP publication ranges", () => {
    it.each(["none", "deflate"] as const)("uses the decrypted resource length with compression %s", async (compression) => {
        const content = Buffer.from("0123456789abcdef".repeat(128) + "end");
        const request = encryptedAsset(content, compression);
        const full = await request();
        expect(await buffer(full.data as NodeJS.ReadableStream)).toEqual(content);

        const size = content.length;
        for (const range of ["bytes=-3", `bytes=${size - 3}-${size + 10}`]) {
            const response = await request(range);
            expect(response).toMatchObject({
                statusCode: 206,
                headers: { "Content-Length": "3", "Content-Range": `bytes ${size - 3}-${size - 1}/${size}` },
            });
            expect(await buffer(response.data as NodeJS.ReadableStream)).toEqual(content.subarray(-3));
        }

        const head = await request("bytes=0-0", "HEAD");
        expect(head).toMatchObject({ statusCode: 200, headers: { "Content-Length": String(size) } });
        expect(head.headers).not.toHaveProperty("Content-Range");
        expect(head.data).toBeUndefined();
        await expect(request(`bytes=${size}-`)).resolves.toMatchObject({
            statusCode: 416, headers: { "Content-Range": `bytes */${size}` },
        });
    });

    it("slices a late seek once across native LCP decryption chunks", async () => {
        const chunkSize = getDefaultHighWaterMark(false);
        const content = randomBytes(4 * chunkSize + 3);
        const request = encryptedAsset(content, "none", true);
        const start = 3 * chunkSize - 32;
        const end = start + 63;
        const response = await request(`bytes=${start}-${end}`);
        expect(response).toMatchObject({
            statusCode: 206,
            headers: { "Content-Length": "64", "Content-Range": `bytes ${start}-${end}/${content.length}` },
        });
        expect(await buffer(response.data as NodeJS.ReadableStream)).toEqual(content.subarray(start, end + 1));
    });
});
