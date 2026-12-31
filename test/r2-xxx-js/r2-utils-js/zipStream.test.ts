import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Zip1 } from "@r2-utils-js/_utils/zip/zip1";
import { ZipFile } from "yazl";

jest.mock("node:fs", () => {
    const actual = jest.requireActual<typeof import("node:fs")>("node:fs");
    return {
        ...actual,
        createReadStream: jest.fn(actual.createReadStream),
    };
});

const createReadStream = fs.createReadStream as jest.MockedFunction<typeof fs.createReadStream>;
const actualCreateReadStream = jest.requireActual<typeof import("node:fs")>("node:fs").createReadStream;

let folder: string;

beforeEach(() => {
    createReadStream.mockReset();
    createReadStream.mockImplementation(actualCreateReadStream);
});

afterEach(() => {
    if (folder) {
        fs.rmSync(folder, { recursive: true, force: true });
    }
});

async function writeZip(entries: Record<string, string>) {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-zip-stream-"));
    const file = path.join(folder, "book.zip");
    const zip = new ZipFile();
    for (const [name, value] of Object.entries(entries)) {
        zip.addBuffer(Buffer.from(value), name);
    }
    zip.end();
    await pipeline(zip.outputStream, fs.createWriteStream(file));
    return file;
}

const consume = async (stream: NodeJS.ReadableStream) => {
    const chunks: Buffer[] = [];
    await pipeline(stream, new Writable({
        write(chunk, _encoding, callback) {
            chunks.push(Buffer.from(chunk));
            callback();
        },
    }));
    return Buffer.concat(chunks).toString();
};

describe("Zip1 entry streams", () => {
    it.each(["stored.txt", "deflated.txt"])("keeps reading %s after the archive is closed", async (entry) => {
        const content = "content ".repeat(10000);
        const file = await writeZip({ "stored.txt": content, "deflated.txt": content });
        const zip = await Zip1.loadPromise(file);
        try {
            const { stream } = await zip.entryStreamPromise(entry);
            zip.freeDestroy();
            expect(await consume(stream)).toBe(content);
            expect(() => zip.freeDestroy()).not.toThrow();
        } finally {
            zip.freeDestroy();
        }
    });

    it.each(["stored.txt", "deflated.txt"])("forwards read failures on %s to the consumer", async (entry) => {
        const file = await writeZip({ "stored.txt": "a", "deflated.txt": "a" });
        const zip = await Zip1.loadPromise(file);
        try {
            const failure = new Error("entry read failed");
            createReadStream.mockImplementationOnce(() => {
                const source = new Readable({
                    read() {
                        setImmediate(() => this.destroy(failure));
                    },
                });
                return source as fs.ReadStream;
            });
            const { stream } = await zip.entryStreamPromise(entry);
            await expect(consume(stream)).rejects.toThrow("entry read failed");
        } finally {
            zip.freeDestroy();
        }
    });
});
