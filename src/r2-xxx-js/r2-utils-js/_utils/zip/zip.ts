// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { Readable } from "node:stream";
import { RangeStream } from "../stream/RangeStream";

export interface IStreamAndLength {
    stream: NodeJS.ReadableStream;
    length: number;
    reset: () => Promise<IStreamAndLength>;
}

export interface IZipEntryMetadata {
    entryLength: number;
    isEntryCompressed: boolean;
}

export interface IZip {
    hasEntries: () => boolean;
    entriesCount: () => number;
    hasEntry: (entryPath: string) => boolean;
    getEntries: () => Promise<string[]>;
    entryMetadata: (entryPath: string) => IZipEntryMetadata | undefined;
    entryStreamPromise: (entryPath: string) => Promise<IStreamAndLength>;
    entryStreamRangePromise: (entryPath: string, begin: number, end: number) => Promise<IStreamAndLength>;
    freeDestroy: () => void;
}

export abstract class Zip implements IZip {
    public abstract hasEntries(): boolean;
    public abstract entriesCount(): number;
    public abstract hasEntry(entryPath: string): boolean;
    public abstract getEntries(): Promise<string[]>;
    public abstract entryMetadata(entryPath: string): IZipEntryMetadata | undefined;
    public abstract entryStreamPromise(entryPath: string): Promise<IStreamAndLength>;
    public abstract freeDestroy(): void;

    public async entryStreamRangePromise(entryPath: string, begin: number, end: number): Promise<IStreamAndLength> {

        return byteRange(await this.entryStreamPromise(entryPath), begin, end);
    }
}

export function byteRange(entry: IStreamAndLength, begin: number, end: number): IStreamAndLength {
    const source = entry.stream;
    const range = new RangeStream(Math.max(0, begin), end < 0 ? entry.length - 1 : end, entry.length);
    source.once("error", (err) => range.destroy(err));
    // A short range can finish long before the underlying ZIP entry reaches EOF.
    const stop = () => {
        source.unpipe(range);
        if (source instanceof Readable && !source.destroyed) source.destroy();
    };
    range.once("finish", stop);
    range.once("close", stop);
    return {
        length: entry.length,
        stream: source.pipe(range),
        reset: async () => byteRange(await entry.reset(), begin, end),
    };
}
