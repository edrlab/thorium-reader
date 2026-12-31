import { afterAll, afterEach, beforeAll, expect, jest, test } from "@jest/globals";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";

import { Zip1 } from "@r2-utils-js/_utils/zip/zip1";
import { PublicationCache } from "readium-desktop/main/streamer/publicationCache";

const fs = jest.requireActual<typeof import("node:fs")>("node:fs");
const { close, read } = fs;
const directory = fs.mkdtempSync(join(tmpdir(), "thorium-zip-shutdown-"));
const file = join(directory, "book.epub");
const cache = new PublicationCache(Zip1.loadPromise);
const stored = Buffer.from("application/epub+zip");
const compressed = randomBytes(512 * 1024);

beforeAll(async () => {
    const archive = new ZipFile();
    const written = pipeline(archive.outputStream, fs.createWriteStream(file));
    archive.addBuffer(stored, "mimetype", { compress: false });
    archive.addBuffer(compressed, "page.bin", { compress: true });
    archive.end();
    await written;
});

afterEach(() => {
    cache.remove(file);
    jest.restoreAllMocks();
});

afterAll(() => fs.rmSync(directory, { recursive: true, force: true }));

// Hold delivery of a real positional read. The first call for each entry reads
// its local header, the next reads the payload from the same descriptor.
function holdNextRead() {
    const io: {
        read(fd: number, data: Buffer, offset: number, length: number, position: number,
            callback: (error: NodeJS.ErrnoException | null, count: number, bytes: Buffer) => void): void;
    } = fs;
    return new Promise<{ fd: number; bytes: Buffer; resume: (failure?: Error) => void }>((resolve) => {
        jest.spyOn(io, "read").mockImplementationOnce((fd, data, offset, length, position, callback) => {
            read(fd, data, offset, length, position, (error, count, bytes) => {
                resolve({ fd, bytes, resume: failure => callback(failure ?? error, failure ? 0 : count, bytes) });
            });
        });
    });
}

function observeClose() {
    const spy = jest.spyOn(fs, "close");
    const closed = new Promise<number>((resolve, reject) => {
        spy.mockImplementationOnce((fd, callback) => close(fd, (error) => {
            callback?.(error);
            if (error) reject(error);
            else resolve(fd);
        }));
    });
    return { closed, spy };
}

test("a failed directory read closes its descriptor and leaves the book available for a retry", async () => {
    const { closed, spy } = observeClose();
    const directoryRead = holdNextRead();
    const failure = new Error("directory read failed");
    const rejected = expect(cache.load(file)).rejects.toBe(failure);
    const pending = await directoryRead;
    pending.resume(failure);
    await rejected;
    expect(await closed).toBe(pending.fd);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(cache.get(file)).toBeUndefined();

    const retry = await cache.load(file);
    await expect(retry.entryStreamPromise("missing")).rejects.toThrow("no such path in zip");
    expect(await buffer((await retry.entryStreamPromise("mimetype")).stream)).toEqual(stored);
});

test("eviction during two local header reads lets both entries finish independently of a reopened archive", async () => {
    const original = await cache.load(file);
    const { closed, spy } = observeClose();
    const first = holdNextRead();
    const second = holdNextRead();
    const page = original.entryStreamPromise("page.bin");
    const mime = original.entryStreamPromise("mimetype");
    const [pageHeader, mimeHeader] = await Promise.all([first, second]);
    expect(pageHeader.fd).toBe(mimeHeader.fd);

    cache.remove(file);
    expect(cache.get(file)).toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
    const replacement = await cache.load(file);
    expect(replacement).not.toBe(original);
    pageHeader.resume();
    const entry = await page;
    expect((await buffer(entry.stream)).equals(compressed)).toBe(true);
    await expect(entry.reset()).rejects.toThrow("Archive closed");
    expect(spy).not.toHaveBeenCalled();

    mimeHeader.resume();
    expect(await buffer((await mime).stream)).toEqual(stored);
    expect(await closed).toBe(pageHeader.fd);
    original.freeDestroy();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(cache.get(file)).toBe(replacement);
    expect(await buffer((await replacement.entryStreamPromise("mimetype")).stream)).toEqual(stored);
});

test("a raw compressed data read error reaches the consumer and releases the evicted archive", async () => {
    const zip = await cache.load(file);
    const { closed } = observeClose();
    const header = holdNextRead();
    const payload = holdNextRead();
    const body = zip.entryStreamPromise("page.bin").then(entry => buffer(entry.stream));
    (await header).resume();
    const pending = await payload;
    cache.remove(file);
    const failure = Object.assign(new Error("entry read failed"), { code: "EIO" });
    const rejection = expect(body).rejects.toBe(failure);
    pending.resume(failure);
    await rejection;
    expect(await closed).toBe(pending.fd);
});

test.each(["mimetype", "page.bin"])("corrupt %s data fails the consumer and releases the archive", async name => {
    const zip = await cache.load(file);
    const { closed } = observeClose();
    const header = holdNextRead();
    const payload = holdNextRead();
    const body = zip.entryStreamPromise(name).then(entry => buffer(entry.stream));
    (await header).resume();
    const pending = await payload;
    cache.remove(file);
    if (name === "mimetype") {
        pending.bytes[0] ^= 1;
    } else {
        pending.bytes[0] |= 6; // Reserved DEFLATE block type.
    }
    pending.resume();
    await expect(body).rejects.toMatchObject(name === "mimetype" ? { message: "Invalid CRC" } : { code: "Z_DATA_ERROR" });
    expect(await closed).toBe(pending.fd);
});

test("a short range, its reset and cancellation of an in-flight range all release the ZIP", async () => {
    const zip = await cache.load(file);
    const { closed, spy } = observeClose();
    const range = await zip.entryStreamRangePromise("page.bin", 7, 42);
    expect(range.length).toBe(compressed.length);
    expect(await buffer(range.stream)).toEqual(compressed.subarray(7, 43));
    expect(await buffer((await range.reset()).stream)).toEqual(compressed.subarray(7, 43));

    const header = holdNextRead();
    const payload = holdNextRead();
    const opening = zip.entryStreamRangePromise("page.bin", 5, -1);
    (await header).resume();
    const active = await opening;
    const pending = await payload;
    cache.remove(file);
    (active.stream as Readable).destroy();
    expect(spy).not.toHaveBeenCalled();
    pending.resume();
    expect(await closed).toBe(pending.fd);
    expect(spy).toHaveBeenCalledTimes(1);
});
