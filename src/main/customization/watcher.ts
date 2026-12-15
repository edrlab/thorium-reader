// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END=

import chokidar from "chokidar";
import * as fs from "node:fs";
import path from "node:path";
import { EXT_THORIUM } from "readium-desktop/common/extension";

export type TProfileFileEvent = "add" | "change" | "unlink";

export function customizationStartFileWatcherFromWellKnownFolder(
    wellKnownFolder: string, callback: (fileName: string, event: TProfileFileEvent) => void,
) {
    const folder = path.resolve(wellKnownFolder);
    const directory = fs.lstatSync(folder, { bigint: true, throwIfNoEntry: false });
    if (!directory?.isDirectory()) return undefined;

    const watcher = chokidar.watch(folder, {
        ignored: (file) => !!path.relative(folder, file) && path.extname(file).toLowerCase() !== EXT_THORIUM,
        depth: 0,
        followSymlinks: false,
        // Reconcile on ready to catch changes between the startup scan and subscription.
        ignoreInitial: true,
        awaitWriteFinish: true,
        atomic: true,
    });
    watcher.on("all", (event, file) => {
        if ((event === "add" || event === "change" || event === "unlink") && path.extname(file).toLowerCase() === EXT_THORIUM) {
            callback(path.basename(file), event);
        }
    });
    return {
        watcher,
        isCurrent: () => {
            const current = fs.lstatSync(folder, { bigint: true, throwIfNoEntry: false });
            return current?.isDirectory() && current.dev === directory.dev && current.ino === directory.ino;
        },
    };
}
