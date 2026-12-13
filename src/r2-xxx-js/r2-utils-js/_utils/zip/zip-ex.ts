// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import * as fs from "node:fs";
import * as path from "node:path";

import { IStreamAndLength, IZip, IZipEntryMetadata, Zip } from "./zip";

// import * as filehound from "filehound";
// import { bufferToStream } from "../stream/BufferUtils";

const debug = debug_("r2:utils#zip/zip-ex");

const containedPath = (rootPath: string, entryPath: string): string | undefined => {
    try {
        const root = fs.realpathSync(path.resolve(rootPath));
        const full = fs.realpathSync(path.resolve(root, entryPath));
        return full.startsWith(root + path.sep) ? full : undefined;
    } catch {
        return undefined;
    }
};

// const files: string[] = await filehound.create()
//     // .discard("node_modules")
//     // .depth(5)
//     .paths(this.dirPath)
//     // .ext([".epub", ".epub3", ".cbz"])
//     .find();
// Symbolic links are followed (their target must be contained in rootDir), and
// they are listed under the path they are reached through, not their target's path.
// ancestors holds the resolved paths of the directories currently being scanned,
// to break symbolic link cycles.
const scanDir = (rootDir: string, subRootDir: string, ancestors: Set<string>): string[] => {

    const rootPath = path.resolve(rootDir);

    let adjustedFiles: string[] = [];

    for (const name of fs.readdirSync(subRootDir)) {

        const childPath = path.join(subRootDir, name);

        const contained = containedPath(rootDir, childPath);
        if (!contained) {
            continue;
        }

        let stats: fs.Stats;
        try {
            stats = fs.statSync(contained);
        } catch {
            continue; // e.g. dangling symbolic link target
        }

        if (stats.isDirectory()) {
            if (ancestors.has(contained)) {
                continue;
            }
            ancestors.add(contained);
            const subFiles = scanDir(rootDir, childPath, ancestors);
            ancestors.delete(contained);
            adjustedFiles = adjustedFiles.concat(subFiles);
            continue;
        }

        if (!stats.isFile()) {
            continue;
        }

        adjustedFiles.push(path.relative(rootPath, path.resolve(childPath)).split(path.sep).join("/"));
    }

    return adjustedFiles;
};

export class ZipExploded extends Zip {

    public static async loadPromise(dirPath: string): Promise<IZip> {
        return Promise.resolve(new ZipExploded(dirPath));
    }

    private constructor(readonly dirPath: string) {
        super();
        debug("constructor: ZipExploded -- " + dirPath);
    }

    public freeDestroy(): void {
        debug("freeDestroy: ZipExploded -- " + this.dirPath);
    }

    public entriesCount(): number {
        return 0; // TODO: hacky! (not really needed ... but still)
    }

    public hasEntries(): boolean {
        return true; // TODO: hacky
    }

    public hasEntry(entryPath: string): boolean {
        const joined = path.join(this.dirPath, entryPath);
        const contained = containedPath(this.dirPath, joined);
        if (!this.hasEntries() || !contained) {
            return false;
        }
        try {
            return fs.statSync(contained).isFile();
        } catch {
            return false;
        }
    }

    public async getEntries(): Promise<string[]> {

        return new Promise<string[]>((resolve, _reject) => {

            const deepFiles = scanDir(this.dirPath, this.dirPath, new Set<string>([fs.realpathSync(this.dirPath)]));
            // debug(deepFiles);
            resolve(deepFiles);
        });
    }

    public entryMetadata(entryPath: string): IZipEntryMetadata | undefined {
        // if (!this.hasEntry(entryPath)) {
        //     return undefined;
        // }

        const joined = path.join(this.dirPath, entryPath);
        const contained = containedPath(this.dirPath, joined);
        if (!contained) {
            return undefined;
        }

        let stats: fs.Stats;
        try {
            stats = fs.lstatSync(contained);
        } catch {
            return undefined;
        }
        if (!stats.isFile()) {
            return undefined;
        }

        return {
            entryLength: stats.size,
            isEntryCompressed: false,
        };
    }

    public async entryStreamPromise(entryPath: string): Promise<IStreamAndLength> {

        // debug(`entryStreamPromise: ${entryPath}`);

        // if (!this.hasEntries() || !this.hasEntry(entryPath)) {
        //     // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        //     return Promise.reject("no such path in zip exploded: " + entryPath);
        // }

        const joined = path.join(this.dirPath, entryPath);
        const contained = containedPath(this.dirPath, joined);
        if (!contained) {
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            return Promise.reject("no such path in zip exploded: " + entryPath);
        }

        let stats: fs.Stats;
        try {
            stats = fs.lstatSync(contained);
        } catch {
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            return Promise.reject("no such path in zip exploded: " + entryPath);
        }
        if (!stats.isFile()) {
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            return Promise.reject("not a file in zip exploded: " + entryPath);
        }

        const streamAndLength: IStreamAndLength = {
            length: stats.size,
            reset: async () => {
                return this.entryStreamPromise(entryPath);
            },
            stream: fs.createReadStream(contained, { autoClose: false }),
        };

        return Promise.resolve(streamAndLength);
    }
}
