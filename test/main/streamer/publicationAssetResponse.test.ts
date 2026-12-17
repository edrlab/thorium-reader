import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { TaJsonDeserialize } from "@r2-lcp-js/serializable";
import { Publication } from "@r2-shared-js/models/publication";
import { Link } from "@r2-shared-js/models/publication-link";
import { Transformers } from "@r2-shared-js/transform/transformer";
import { TransformerHTML } from "@r2-shared-js/transform/transformer-html";
import { IStreamAndLength } from "@r2-utils-js/_utils/zip/zip";
import { publicationAssetResponse } from "readium-desktop/main/streamer/publicationAssetResponse";

const publication = new Publication();
const url = "thoriumhttps://0.0.0.0/pub/book/audio.mp4";
const audio = TaJsonDeserialize({ href: "audio.mp4", type: "audio/mp4" }, Link);
const restricted = TaJsonDeserialize({
    href: "audio.mp4",
    type: "audio/mp4",
    properties: {
        encrypted: {
            scheme: "http://www.feedbooks.com/audiobooks/access-restriction",
            profile: "https://www.cantookaudio.com",
        },
    },
}, Link);

function entry(content: Buffer, chunkSize = 4096): IStreamAndLength {
    const chunks = [];
    for (let i = 0; i < content.length; i += chunkSize) {
        chunks.push(content.subarray(i, i + chunkSize));
    }
    return {
        length: content.length,
        stream: Readable.from(chunks),
        reset: async () => entry(content, chunkSize),
    };
}

afterEach(() => jest.restoreAllMocks());

describe("publicationAssetResponse", () => {
    it.each([
        ["bytes=0-0", 0, 0],
        ["bytes=198765-198828", 198765, 198828],
        ["bytes=198765-", 198765, 262143],
        ["bytes=-3", 262141, 262143],
        ["bytes=262142-300000", 262142, 262143],
        ["BYTES=-999999", 0, 262143],
    ] as const)("slices ordinary and access-restricted media once for %s", async (range, begin, end) => {
        const content = Buffer.from(Array.from({ length: 262144 }, (_, i) => i % 251));
        for (const link of [audio, restricted]) {
            const response = await publicationAssetResponse(publication, link, entry(content), {
                url, method: "GET", headers: { range },
            }, {});
            expect(response).toMatchObject({
                statusCode: 206,
                headers: {
                    "Content-Length": String(end - begin + 1),
                    "Content-Range": `bytes ${begin}-${end}/${content.length}`,
                },
            });
            const bytes = await buffer(Readable.toWeb(response.data as Readable));
            expect(bytes.equals(content.subarray(begin, end + 1))).toBe(true);
        }
    });

    it("resolves offsets after the entire HTML transformation chain, even inside a UTF-8 character", async () => {
        const link = TaJsonDeserialize({ href: "chapter.xhtml", type: "application/xhtml+xml" }, Link);
        const transforms = new Transformers();
        transforms.add(new TransformerHTML((_pub, _link, _url, text) => text.replace("abc", "école")));
        transforms.add(new TransformerHTML((_pub, _link, _url, text, session) => session + text));
        jest.spyOn(Transformers, "instance").mockReturnValue(transforms);
        const content = Buffer.from("<p>abc</p>");
        const transformed = Buffer.from("test<p>école</p>");
        const request = { url: "thoriumhttps://0.0.0.0/pub/book/chapter.xhtml", method: "GET" };
        const response = await publicationAssetResponse(publication, link, entry(content, 2),
            { ...request, headers: { range: "bytes=8-12" } }, {}, "test");
        expect(response).toMatchObject({
            statusCode: 206,
            headers: { "Content-Range": `bytes 8-12/${transformed.length}`, "Content-Length": "5" },
        });
        expect(await buffer(response.data as Readable)).toEqual(transformed.subarray(8, 13));
    });

    it.each(["bytes=6-", "bytes=-0", "bytes=5-3", "bytes=1-2,4-5", "bytes=1junk-2", "bytes=-"])(
        "rejects %s without sending the resource", async (range) => {
            const source = entry(Buffer.from("abcdef"));
            const response = await publicationAssetResponse(publication, undefined, source, {
                url, method: "GET", headers: { range },
            }, {});
            expect(response).toMatchObject({
                statusCode: 416, headers: { "Content-Range": "bytes */6", "Content-Length": "0" },
            });
            expect(response.data).toBeUndefined();
            expect((source.stream as Readable).destroyed).toBe(true);
        },
    );

    it("never advertises a negative end offset on an empty resource", async () => {
        for (const [method, range, statusCode] of [
            ["GET", undefined, 200], ["GET", "bytes=-1", 200], ["GET", "bytes=0-", 416], ["HEAD", "bytes=0-", 200],
        ] as const) {
            const response = await publicationAssetResponse(publication, undefined, entry(Buffer.alloc(0)), {
                url, method, headers: range ? { range } : {},
            }, {});
            expect(response).toMatchObject({ statusCode, headers: { "Content-Length": "0" } });
            if (statusCode === 416) {
                expect(response.headers).toHaveProperty("Content-Range", "bytes */0");
            } else {
                expect(response.headers).not.toHaveProperty("Content-Range");
            }
            if (method === "HEAD" || statusCode === 416) {
                expect(response.data).toBeUndefined();
            } else {
                expect(await buffer(response.data as Readable)).toHaveLength(0);
            }
        }
    });

    it("preserves the full stream without a byte range, including for unsupported units", async () => {
        const content = Buffer.from("abcdef");
        for (const range of [undefined, "items=0-1"]) {
            const source = entry(content);
            const response = await publicationAssetResponse(publication, restricted, source, {
                url, method: "GET", headers: range ? { range } : {},
            }, {});
            expect(response.statusCode).toBe(200);
            expect(response.headers).not.toHaveProperty("Content-Range");
            expect(response.data).toBe(source.stream);
            expect(await buffer(source.stream)).toEqual(content);
        }
    });

    it("fails the read if a stream ends before its advertised range", async () => {
        const truncated = { ...entry(Buffer.from("abc")), length: 10 };
        const response = await publicationAssetResponse(publication, audio, truncated, {
            url, method: "GET", headers: { range: "bytes=1-4" },
        }, {});
        await expect(buffer(response.data as Readable)).rejects.toThrow("ended before the requested byte range");
    });
});
