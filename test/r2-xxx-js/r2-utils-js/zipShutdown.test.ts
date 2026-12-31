import { expect, jest, test } from "@jest/globals";
import { buffer } from "node:stream/consumers";
import { Zip1 } from "@r2-utils-js/_utils/zip/zip1";

const mockClose = jest.fn();
const mockOpenEntry = jest.fn<(path: string, callback: (error?: Error, entry?: object) => void) => void>();

jest.mock("node:fs", () => ({
    open: (_path: string, _mode: string, done: (err: undefined, fd: number) => void) => done(undefined, 7),
}));
jest.mock("node-stream-zip", () => class {
    public entriesCount = 1;
    public entry = () => ({});
    public close = mockClose;
    public openEntry = mockOpenEntry;
    public on(event: string, callback: () => void) {
        if (event === "ready") callback();
    }
});

test("archive retirement waits for a failed header but never waits for a reader that could not start", async () => {
    const zip = await Zip1.loadPromise("book.epub");
    const failure = new Error("local header read failed");
    mockOpenEntry
        .mockImplementationOnce(() => { throw failure; })
        .mockImplementationOnce((_, ready) => ready(undefined, { method: 0, size: 0, compressedSize: 0 }))
        .mockImplementationOnce((_, ready) => ready(undefined, { method: 99 }));

    await expect(zip.entryStreamPromise("broken")).rejects.toBe(failure);
    const empty = await zip.entryStreamPromise("empty");
    expect(await buffer(empty.stream)).toHaveLength(0);
    await expect(zip.entryStreamPromise("unsupported")).rejects.toThrow("Unknown compression method");

    const pending = zip.entryStreamPromise("pending");
    zip.freeDestroy();
    zip.freeDestroy();
    expect(mockClose).not.toHaveBeenCalled();
    await expect(empty.reset()).rejects.toThrow("Archive closed");
    expect(mockOpenEntry).toHaveBeenCalledTimes(4);
    mockOpenEntry.mock.calls[3][1](failure);
    await expect(pending).rejects.toBe(failure);
    zip.freeDestroy();
    expect(mockClose).toHaveBeenCalledTimes(1);
});
