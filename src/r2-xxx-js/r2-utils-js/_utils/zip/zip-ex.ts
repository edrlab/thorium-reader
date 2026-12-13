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
const scanDir = (rootDir: string, subRootDir: string): string[] => {

    const dirPathNormalized = fs.realpathSync(rootDir);

    const files = fs.readdirSync(subRootDir, { withFileTypes: true }).
        filter((f) => f.isFile()).map((f) => path.join(subRootDir, f.name));

    let adjustedFiles = files.map((file) => {
        const filePathNormalized = fs.realpathSync(file);
        const contained = containedPath(rootDir, filePathNormalized);
        if (!contained) {
            return undefined;
        }

        let relativeFilePath = contained.replace(dirPathNormalized, "");
        // debug(relativeFilePath);

        if (relativeFilePath.indexOf("/") === 0 || relativeFilePath.indexOf("\\") === 0) {
            relativeFilePath = relativeFilePath.substr(1);
        }

        return relativeFilePath;
    }).filter((f) => !!f);

    const folders = fs.readdirSync(subRootDir, { withFileTypes: true }).
        filter((f) => f.isDirectory()).map((f) => path.join(subRootDir, f.name));

    for (const folder of folders) {
        const folderPathNormalized = fs.realpathSync(folder);
        const contained = containedPath(rootDir, folderPathNormalized);
        if (!contained) {
            continue;
        }

        const subFiles = scanDir(rootDir, contained);
        adjustedFiles = adjustedFiles.concat(subFiles);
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
        return this.hasEntries() && !!contained && fs.existsSync(contained); // could also map against cached getEntries(), but instead we check like existence
    }

    public async getEntries(): Promise<string[]> {

        return new Promise<string[]>((resolve, _reject) => {

            const deepFiles = scanDir(this.dirPath, this.dirPath);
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

        const stats = fs.lstatSync(contained);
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

        const stats = fs.lstatSync(contained);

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
