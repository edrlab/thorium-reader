// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END=

import debug_ from "debug";
import path from "node:path";

// Logger
const debug = debug_("readium-desktop:main#utils/customization/watcher");

// const debug = (...arg: any[]) => { process.stderr.write(`readium-desktop:main#utils/customization/watcher: ${arg.map((v) => typeof v === "string" || typeof v === "number" ? v : JSON.stringify(v, null, 4))}\n`);};

// import os from "node:os";
import chokidar, { FSWatcher } from "chokidar";
import * as fs from "node:fs";
import { EXT_THORIUM } from "readium-desktop/common/extension";

export let __chokidarWatcherInstance: FSWatcher = undefined;

export type TProfileFileEvent = "add" | "change" | "unlink";

export function customizationStartFileWatcherFromWellKnownFolder(wellKnownFolder: string, callback: (fileName: string, event: TProfileFileEvent) => void): FSWatcher {

/**
* Polling is not necessary in win11, So let's disable it for the moment
*/
    const _isWindows = false; // true; // os.platform() === "win32";

    wellKnownFolder = path.join(wellKnownFolder, "/").replace(/\\/g, "/");
    const resolvedWellKnownFolder = path.resolve(wellKnownFolder);

    if (!fs.existsSync(wellKnownFolder)) {
        return undefined;
    }

    debug("START FILE WATCHING FROM ", wellKnownFolder);

    const watcher  = __chokidarWatcherInstance = chokidar.watch(
        wellKnownFolder
        //`*${EXT_THORIUM}`
        , {

        // cwd: wellKnownFolder, // not working with the glob *.thorium, so let's filter it in ignored callback
        persistent: true, // default true

        alwaysStat: false, // default false

        // keep .thorium files
        ignored: (file, stats) => {

            const ignor = !(
                path.resolve(file) === resolvedWellKnownFolder ||
                (/*stats?.isFile() &&*/ file.endsWith(EXT_THORIUM))
            );
            debug(`IGNORED TEST? "${file}", Directory=${stats?.isDirectory()}, file=${stats?.isFile()} =====> ${ignor ? "IGNORED" : "KEEPED"}`);
            return ignor;
            // return false;
        },

        // awaitWriteFinish: true, // emit single event when chunked writes are completed
        // atomic: true, // emit proper events when "atomic writes" (mv _tmp file) are used // default true

        // The options also allow specifying custom intervals in ms
        usePolling: _isWindows ? true : false, // default false
        awaitWriteFinish: _isWindows ? {
          stabilityThreshold: 2000,
          pollInterval: 1000,
        } : true,
        atomic: _isWindows ? 1000 : true,

        pollingInterval: 1000,
        pollingBinaryInterval: 1000,

        // cwd: '.',
        depth: 0, // only current directory

        followSymlinks: true, // symlinks are authorized !?
        ignoreInitial: false, // doesn't emit when instanciate // default false
        ignorePermissionErrors: !__TH__IS_DEV__, // If watching fails due to EPERM or EACCES with this set to true, the errors will be suppressed silently.
    });

    watcher
        .on("add", (absoluteFilePath) => {
            debug(`FSWatch: File ${absoluteFilePath} has been added`);
            debug("START callback");

            if (path.extname(absoluteFilePath) !== EXT_THORIUM) {
                debug("FSWatch: WATCHER ERROR!: Not in .thorium !!?", absoluteFilePath);
                return;
            }
            const fileName = path.basename(absoluteFilePath);
            callback(fileName, "add");
        })
        .on("change", (absoluteFilePath) => {
            debug(`FSWatch: File ${absoluteFilePath} has been changed`);
            debug("START callback");

            if (path.extname(absoluteFilePath) !== EXT_THORIUM) {
                debug("FSWatch: WATCHER ERROR!: Not in .thorium !!?", absoluteFilePath);
                return;
            }
            const fileName = path.basename(absoluteFilePath);
            callback(fileName, "change");
        })
        .on("unlink", (absoluteFilePath) => {
            debug(`FSWatch: File ${absoluteFilePath} has been removed`);

            if (path.extname(absoluteFilePath) !== EXT_THORIUM) {
                debug("FSWatch: WATCHER ERROR!: Not in .thorium !!?", absoluteFilePath);
                return;
            }
            const fileName = path.basename(absoluteFilePath);
            callback(fileName, "unlink");
        });

    // More possible events.
    watcher
        .on("addDir", (absoluteFilePath) => debug(`FSWatch: Directory ${absoluteFilePath} has been added`))
        .on("unlinkDir", (absoluteFilePath) => debug(`FSWatch: Directory ${absoluteFilePath} has been removed`))
        .on("error", (error) => {
            debug(`FSWatch: Watcher error: ${error}`);

            // TODO pentotially send an event to do manually profile checking/provisioning
        })
        .on("ready", () => debug("FSWatch: Initial scan complete. Ready for changes in " + wellKnownFolder))
        .on("raw", (event, absoluteFilePath, details) => {
            // internal
            debug("FSWatch: Raw event info:", event, absoluteFilePath, details);
        });

    return watcher;
}
