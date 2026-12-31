// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import * as fs from "node:fs";
import { Readable, Transform } from "node:stream";
import * as zlib from "node:zlib";

import StreamZip from "node-stream-zip";

import { IStreamAndLength, IZip, IZipEntryMetadata, Zip } from "./zip";

const LOCAL_HEADER_SIZE = 30;
const STORED = 0;
const DEFLATED = 8;
const FLG_DESC = 0x8;

class EntryVerifyStream extends Transform {
    private crc = 0;
    private size = 0;

    constructor(private readonly expectedCrc: number, private readonly expectedSize: number) {
        super();
    }

    public _transform(chunk: Buffer, _encoding: string, callback: (error?: Error | null, data?: Buffer) => void): void {
        this.size += chunk.length;
        if (this.size > this.expectedSize) {
            callback(new Error("Invalid size"));
            return;
        }
        this.crc = zlib.crc32(chunk, this.crc);
        callback(null, chunk);
    }

    public _flush(callback: (error?: Error | null) => void): void {
        if (this.size !== this.expectedSize) {
            callback(new Error("Invalid size"));
        } else if (this.crc !== this.expectedCrc) {
            callback(new Error("Invalid CRC"));
        } else {
            callback();
        }
    }
}

function pipeWithErrorForwarding(source: Readable, destination: Transform): Readable {
    source.on("error", (err) => {
        if (!destination.destroyed) {
            destination.destroy(err);
        }
    });
    destination.on("close", () => {
        if (!source.destroyed) {
            source.destroy();
        }
    });
    return source.pipe(destination);
}

// import { setDefaultHighWaterMark } from "node:stream";

// import { bufferToStream } from "../stream/BufferUtils";

const debug = debug_("r2:utils#zip/zip1");

export class Zip1 extends Zip {

    public static async loadPromise(filePath: string): Promise<IZip> {

        return new Promise<IZip>((resolve, reject) => {

            // setDefaultHighWaterMark(false, 65536);

            const zip = new StreamZip({
                file: filePath,
                storeEntries: true,
                // chunkSize: 65536,
            });

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            zip.on("error", (err: any) => {
                debug("--ZIP error: " + filePath);
                debug(err);

                // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
                reject(err);
            });

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            zip.on("entry", (_entry: any) => {
                // console.log("--ZIP: entry");
                // debug(entry.name);
            });

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            zip.on("extract", (entry: any, file: any) => {
                debug("--ZIP extract:");
                debug(entry.name);
                debug(file);
            });

            zip.on("ready", () => {
                // console.log("--ZIP: ready");
                // console.log(zip.entriesCount);

                // const entries = zip.entries();
                // console.log(entries);

                resolve(new Zip1(filePath, zip));
            });
        });
    }

    private destroyed = false;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private constructor(readonly filePath: string, readonly zip: any) {
        super();
    }

    public freeDestroy(): void {
        debug("freeDestroy: Zip1 -- " + this.filePath);
        if (this.zip && !this.destroyed) {
            this.destroyed = true;
            this.zip.close();
        }
    }

    public entriesCount(): number {
        return this.zip.entriesCount;
    }

    public hasEntries(): boolean {
        return this.entriesCount() > 0;
    }

    public hasEntry(entryPath: string): boolean {
        return this.hasEntries()
            && this.zip.entries()[entryPath];
    }

    public async getEntries(): Promise<string[]> {

        if (!this.hasEntries()) {
            return Promise.resolve([]);
        }
        return Promise.resolve(Object.keys(this.zip.entries()));
    }

    public entryMetadata(entryPath: string): IZipEntryMetadata | undefined {
        if (!this.hasEntries()) {
            return undefined;
        }

        const entry = this.zip.entries()[entryPath];
        if (!entry) {
            return undefined;
        }

        const isEntryCompressed = entry.method !== 0;
        return {
            entryLength: isEntryCompressed ? entry.compressedSize : entry.size,
            isEntryCompressed,
        };
    }

    public async entryStreamPromise(entryPath: string): Promise<IStreamAndLength> {

        // debug(`entryStreamPromise: ${entryPath}`);

        if (!this.hasEntries() || !this.hasEntry(entryPath)) {
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            return Promise.reject("no such path in zip: " + entryPath);
        }

        // return new Promise<IStreamAndLength>((resolve, _reject) => {
        //     const buffer: Buffer = this.zip.entryDataSync(entryPath);
        //     const streamAndLength: IStreamAndLength = {
        //         length: buffer.length,
        //         stream: bufferToStream(buffer),
        //     };
        //     resolve(streamAndLength);
        // });

        return new Promise<IStreamAndLength>((resolve, reject) => {

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            this.zip.openEntry(entryPath, (err: any, entry: any) => {
                if (err) {
                    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
                    reject(err);
                    return;
                }
                if (entry.method !== STORED && entry.method !== DEFLATED) {
                    reject(new Error("Unknown compression method: " + entry.method));
                    return;
                }

                let stream: Readable;
                if (entry.compressedSize === 0) {
                    stream = Readable.from([]);
                } else {
                    const dataOffset = entry.offset + LOCAL_HEADER_SIZE + entry.fnameLen + entry.extraLen;
                    stream = fs.createReadStream(this.filePath, {
                        start: dataOffset,
                        end: dataOffset + entry.compressedSize - 1,
                    });
                }
                if (entry.method === DEFLATED) {
                    stream = pipeWithErrorForwarding(stream, zlib.createInflateRaw());
                }
                if ((entry.flags & FLG_DESC) !== FLG_DESC) {
                    stream = pipeWithErrorForwarding(stream, new EntryVerifyStream(entry.crc, entry.size));
                }

                const streamAndLength: IStreamAndLength = {
                    length: entry.size,
                    reset: async () => {
                        return this.entryStreamPromise(entryPath);
                    },
                    stream,
                };
                resolve(streamAndLength);
            });
        });
    }
}
