import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { PassThrough, Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { setImmediate } from "node:timers/promises";
import { deflateRawSync } from "node:zlib";
import { LCP } from "@r2-lcp-js/parser/epub/lcp";
import { TaJsonDeserialize } from "@r2-lcp-js/serializable";
import { Publication } from "@r2-shared-js/models/publication";
import { Link } from "@r2-shared-js/models/publication-link";
import { Transformers } from "@r2-shared-js/transform/transformer";
import { streamToBufferPromise } from "@r2-utils-js/_utils/stream/BufferUtils";
import { IStreamAndLength } from "@r2-utils-js/_utils/zip/zip";
import { transformPublicationStream } from "readium-desktop/main/streamer/transformPublicationStream";

const content = Buffer.from(Array.from({ length: 262144 }, (_, i) => i % 251));
const publication = new Publication();
const restrictedLink = TaJsonDeserialize({
    href: "audio.mp4",
    type: "audio/mp4",
    properties: {
        encrypted: {
            scheme: "http://www.feedbooks.com/audiobooks/access-restriction",
            profile: "https://www.cantookaudio.com",
        },
    },
}, Link);

function fullStream(data = content): IStreamAndLength {
    const chunkSize = 65536;
    const chunks = Array.from({ length: Math.ceil(data.length / chunkSize) },
        (_, i) => data.subarray(i * chunkSize, (i + 1) * chunkSize));
    return {
        length: data.length,
        stream: Readable.from(chunks),
        reset: async () => fullStream(data),
    };
}

afterEach(() => jest.restoreAllMocks());

describe("transformPublicationStream", () => {
    it.each([
        ["bytes=0-63", 0, 63],
        ["bytes=198765-198828", 198765, 198828],
        ["bytes=198765-", 198765, content.length - 1],
        ["bytes=-17", content.length - 17, content.length - 1],
        ["bytes=262140-999999", 262140, content.length - 1],
        ["bytes=-999999", 0, content.length - 1],
    ] as const)("slices access-restricted media once for %s", async (header, begin, end) => {
        const result = await transformPublicationStream(publication, restrictedLink, undefined,
            fullStream(), header, undefined);
        expect(result.statusCode).toBe(206);
        expect(result.contentRange).toBe(`bytes ${begin}-${end}/${content.length}`);
        expect(result.length).toBe(end - begin + 1);
        expect(await streamToBufferPromise(result.data)).toEqual(content.subarray(begin, end + 1));
    });

    it.each([undefined, "items=0-1", "bytes=-", "bytes=1x-5", "bytes=0-2,4-6"])(
        "returns the full representation for absent or unsupported range %s", async (header) => {
            const original = fullStream();
            const result = await transformPublicationStream(publication, restrictedLink, undefined,
                original, header, undefined);
            expect(result.statusCode).toBe(200);
            expect(result.contentRange).toBeUndefined();
            expect(result.data).toBe(original.stream);
            expect(result.length).toBe(content.length);
        });

    it.each(["bytes=262144-", "bytes=-0", "bytes=5-3"])("rejects %s without sending data", async (header) => {
        const original = fullStream();
        const result = await transformPublicationStream(publication, restrictedLink, undefined,
            original, header, undefined);
        expect(result).toEqual({ statusCode: 416, contentRange: `bytes */${content.length}`, length: 0 });
        expect((original.stream as Readable).destroyed).toBe(true);
    });

    it("rejects a suffix range on an empty resource", async () => {
        const empty = { ...fullStream(), length: 0, stream: Readable.from([]) };
        const result = await transformPublicationStream(publication, undefined, undefined, empty, "bytes=-1", undefined);
        expect(result).toEqual({ statusCode: 416, contentRange: "bytes */0", length: 0 });
        expect(empty.stream.destroyed).toBe(true);
    });

    it("cancels the source while the range is still waiting for its first byte", async () => {
        const stream = new PassThrough();
        const transformed = stream.pipe(new PassThrough());
        jest.spyOn(Transformers, "tryStream").mockResolvedValue({ ...fullStream(), stream: transformed });
        const result = await transformPublicationStream(publication, restrictedLink, undefined,
            { ...fullStream(), stream }, "bytes=9000-9999", undefined);
        const output = result.data as Readable;
        const body = expect(buffer(Readable.toWeb(output))).rejects.toThrow();
        stream.write(content.subarray(0, 100));
        await setImmediate();
        expect(transformed.readableLength).toBe(0);
        output.destroy();
        await setImmediate();
        expect(transformed.destroyed).toBe(true);
        expect(stream.destroyed).toBe(true);
        await body;
    });

    it("cancels a range before the response body is read", async () => {
        const stream = new PassThrough();
        const result = await transformPublicationStream(publication, undefined, undefined,
            { ...fullStream(), stream }, "bytes=-3", undefined);
        await Readable.toWeb(result.data as Readable).cancel();
        await setImmediate();
        expect(stream.destroyed).toBe(true);
    });

    it("stops a still-open source as soon as the requested bytes are delivered", async () => {
        const stream = new PassThrough();
        const result = await transformPublicationStream(publication, undefined, undefined,
            { ...fullStream(), stream }, "bytes=98-102", undefined);
        stream.write(content.subarray(0, 100));
        stream.write(content.subarray(100, 200));
        expect(await buffer(result.data)).toEqual(content.subarray(98, 103));
        expect(stream.destroyed).toBe(true);
    });

    it("reports a truncated range to the consumer", async () => {
        const result = await transformPublicationStream(publication, undefined, undefined,
            { ...fullStream(), stream: Readable.from([content.subarray(0, 100)]) }, "bytes=98-102", undefined);
        await expect(buffer(result.data)).rejects.toThrow("ended before the requested range");
    });

    it("handles a delayed open failure while discarding a 416 source", async () => {
        const stream = new Readable({
            construct(done) {
                setImmediate().then(() => done(new Error("open failed")));
            },
        });
        const closed = new Promise<void>((resolve) => stream.once("close", resolve));
        const result = await transformPublicationStream(publication, undefined, undefined,
            { ...fullStream(), stream }, "bytes=262144-", undefined);
        expect(result.statusCode).toBe(416);
        expect(result.data).toBeUndefined();
        await closed;
    });

    it("resolves suffixes after a length-changing HTML transformation", async () => {
        const link = TaJsonDeserialize({ href: "chapter.xhtml", type: "application/xhtml+xml" }, Link);
        const transformed = { ...fullStream(), length: 6, stream: Readable.from([Buffer.from("abcdef")]) };
        const transform = jest.spyOn(Transformers, "tryStream").mockResolvedValue(transformed);
        const original = fullStream();
        const result = await transformPublicationStream(publication, link, undefined, original, "bytes=-3", undefined);
        expect(transform).toHaveBeenCalledWith(publication, link, undefined, original, false, 0, -1, undefined);
        expect(result.contentRange).toBe("bytes 3-5/6");
        expect(await streamToBufferPromise(result.data)).toEqual(Buffer.from("def"));
    });

    it.each([
        ["none", "bytes=198765-198828", 198765, 198828],
        ["none", "bytes=40000-", 40000, content.length - 1],
        ["none", "bytes=-3", content.length - 3, content.length - 1],
        ["deflate", "bytes=-3", content.length - 3, content.length - 1],
    ] as const)("serves the LCP plaintext range with compression %s for %s", async (compression, header, begin, end) => {
        const book = new Publication();
        book.LCP = new LCP();
        jest.spyOn(book.LCP, "isReady").mockReturnValue(true);
        jest.spyOn(book.LCP, "isNativeNodePlugin").mockReturnValue(true);

        // Keep the IV and padding so the real LCP stream handles chunk boundaries and unpadding.
        const blockSize = 16;
        const payload = compression === "deflate" ? deflateRawSync(content) : content;
        const padding = blockSize - payload.length % blockSize;
        const source = fullStream(Buffer.concat([Buffer.alloc(blockSize), payload, Buffer.alloc(padding, padding)]));
        jest.spyOn(book.LCP, "decrypt").mockImplementation(async (chunk) => ({
            buffer: chunk.subarray(blockSize),
            inflated: false,
        }));
        const link = TaJsonDeserialize({ href: "audio.mp4", type: "audio/mp4", properties: {
            encrypted: {
                algorithm: "http://www.w3.org/2001/04/xmlenc#aes256-cbc",
                scheme: "http://readium.org/2014/01/lcp",
                profile: "http://readium.org/lcp/basic-profile",
                compression,
                originalLength: content.length,
            },
        } }, Link);

        const result = await transformPublicationStream(book, link, undefined, source, header, undefined);
        expect(result.statusCode).toBe(206);
        expect(result.contentRange).toBe(`bytes ${begin}-${end}/${content.length}`);
        expect(result.length).toBe(end - begin + 1);
        const bytes = await streamToBufferPromise(result.data);
        expect(bytes).toHaveLength(result.length);
        expect(bytes.equals(content.subarray(begin, end + 1))).toBe(true);
    });
});
