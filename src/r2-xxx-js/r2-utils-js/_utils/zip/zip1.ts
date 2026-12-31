// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import * as fs from "node:fs";
import { pipeline, Readable, Transform } from "node:stream";
import { promisify } from "node:util";
import { crc32, createInflateRaw } from "node:zlib";
import StreamZip from "node-stream-zip";

import { IStreamAndLength, IZip, IZipEntryMetadata, Zip } from "./zip";

const debug = debug_("r2:utils#zip/zip1");

// openEntry validates the local header and fills in these lengths, which can
// differ from the central directory lengths. They are missing from the typings.
type LocalEntry = StreamZip.ZipEntry & { fnameLen: number; extraLen: number };

export class Zip1 extends Zip {
    private retired = false;
    private activeReads = 0;

    public static async loadPromise(filePath: string): Promise<IZip> {
        const fd = await promisify(fs.open)(filePath, "r");
        const zip = new StreamZip({ fd, storeEntries: true });
        return new Promise<IZip>((resolve, reject) => {
            zip.on("error", (err: Error) => {
                zip.close();
                reject(err);
            });
            zip.on("ready", () => resolve(new Zip1(filePath, zip, fd)));
        });
    }

    private constructor(readonly filePath: string, private readonly zip: StreamZip, private readonly fd: number) {
        super();
    }

    public freeDestroy(): void {
        if (this.retired) return;
        this.retired = true;
        if (!this.activeReads) this.zip.close();
    }

    private releaseRead(): void {
        if (--this.activeReads === 0 && this.retired) this.zip.close();
    }

    public entriesCount(): number {
        return this.zip.entriesCount;
    }

    public hasEntries(): boolean {
        return this.entriesCount() > 0;
    }

    public hasEntry(entryPath: string): boolean {
        return this.hasEntries()
            && !!this.zip.entry(entryPath);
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
        if (this.retired) throw new Error("Archive closed");
        if (!this.hasEntry(entryPath)) throw new Error("no such path in zip: " + entryPath);

        // Reserve the shared descriptor before the first asynchronous header read.
        this.activeReads++;
        let source: fs.ReadStream | undefined;
        try {
            const entry = await new Promise<LocalEntry>((resolve, reject) => {
                this.zip.openEntry(entryPath, (err, local) => {
                    if (err) reject(err);
                    else resolve(local as LocalEntry);
                }, false);
            });

            if (entry.method !== 0 && entry.method !== 8) throw new Error("Unknown compression method: " + entry.method);
            const reset = () => this.entryStreamPromise(entryPath);
            if (!entry.compressedSize) {
                if (entry.size) throw new Error("Invalid size");
                return { length: 0, stream: Readable.from([]), reset };
            }

            // StreamZip.stream hides the raw DEFLATE source, so its read errors
            // cannot be handled by the consumer. Own the complete pipeline here.
            const start = entry.offset + 30 + entry.fnameLen + entry.extraLen;
            source = fs.createReadStream(this.filePath, {
                fd: this.fd,
                start,
                end: start + entry.compressedSize - 1,
                fs: {
                    read: fs.read,
                    // ReadStream calls close only after outstanding I/O has settled,
                    // even on cancellation. Only StreamZip closes the shared fd.
                    close: (_fd, done) => {
                        this.releaseRead();
                        done();
                    },
                },
            });

            let size = 0;
            let checksum = 0;
            const verifyCrc = !(entry.flags & 8);
            const stream = new Transform({
                transform(chunk: Buffer, _encoding, done) {
                    size += chunk.length;
                    if (size > entry.size) return done(new Error("Invalid size"));
                    if (verifyCrc) checksum = crc32(chunk, checksum);
                    done(undefined, chunk);
                },
                flush(done) {
                    if (size !== entry.size) return done(new Error("Invalid size"));
                    if (verifyCrc && checksum !== entry.crc) return done(new Error("Invalid CRC"));
                    done();
                },
            });
            pipeline(entry.method === 8 ? [source, createInflateRaw(), stream] : [source, stream], (err) => {
                if (err) debug("ZIP entry stream", entryPath, err);
            });
            return { length: entry.size, stream, reset };
        } catch (err) {
            source?.destroy();
            throw err;
        } finally {
            if (!source) this.releaseRead();
        }
    }
}
