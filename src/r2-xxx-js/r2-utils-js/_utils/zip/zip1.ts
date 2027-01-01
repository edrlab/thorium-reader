// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import type { Readable } from "node:stream";

import StreamZip from "node-stream-zip";

import { IStreamAndLength, IZip, IZipEntryMetadata, Zip } from "./zip";

// import { setDefaultHighWaterMark } from "node:stream";

// import { bufferToStream } from "../stream/BufferUtils";

const debug = debug_("r2:utils#zip/zip1");

// node-stream-zip pipes a ZIP reader through optional inflate and CRC streams.
// On cancellation, closing the destination alone leaves its private source reading.
function stopEntrySource(source: Readable) {
    if (source.readableEnded || source.destroyed) return;
    source.once("unpipe", stopEntrySource);
    source.once("error", (err) => debug("Cancelled ZIP entry read", err));
    source.destroy();
}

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

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    private constructor(readonly filePath: string, readonly zip: any) {
        super();
    }

    public freeDestroy(): void {
        debug("freeDestroy: Zip1 -- " + this.filePath);
        if (this.zip) {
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
            this.zip.stream(entryPath, (err: any, stream: NodeJS.ReadableStream) => {
                if (err) {
                    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
                    reject(err);
                    return;
                }

                const entry = this.zip.entries()[entryPath];
                stream.once("unpipe", stopEntrySource);

                // const passtream = new PassThrough({
                //   readableHighWaterMark: 65536,
                //   writableHighWaterMark: 65536,
                // });
                // stream.pipe(passtream);

                const streamAndLength: IStreamAndLength = {
                    length: entry.size,
                    reset: async () => {
                        return this.entryStreamPromise(entryPath);
                    },
                    stream, // : passtream,
                };
                resolve(streamAndLength);
            });
        });
    }
}
