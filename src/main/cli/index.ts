// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { app, dialog } from "electron";
import * as path from "node:path";
import * as fs from "node:fs";
import { lockInstance } from "readium-desktop/main/cli/lock";
import { closeProcessLock } from "../di";
import { EOL } from "node:os";
import { diMainGet } from "readium-desktop/main/di";
import { createStoreFromDi } from "../di";
import { needToPersistFinalState } from "../redux/sagas/persist";
import { appActions } from "../redux/actions";
import { getOpenFileFromCliChannel, getOpenTitleFromCliChannel } from "../event";
import { isOpenUrl, setOpenUrl } from "./url";
import { globSync } from "glob";
import { type Store } from "redux";
import { settingsActions } from "readium-desktop/common/redux/actions";
import { PublicationView } from "readium-desktop/common/views/publication";
import { isAcceptedExtension } from "readium-desktop/common/extension";
import { FORCE_PROD_DB_IN_DEV, USER_DATA_FOLDER } from "readium-desktop/common/constant";
import { PersistRootState, RootState } from "../redux/states";
import { appendFileSyncWithRotation } from "readium-desktop/utils/log";
import { findUnsafeCliArg, findUnsafeEnv } from "./cli-args-env-vars-filter";
import { parseCliArgs, type CliParseResult } from "./parse-args";

// Logger
const debug = debug_("readium-desktop:cli:process");

// single Instance Lock
const gotTheLock = lockInstance();

if (gotTheLock) {
    debug("GOT THE LOCK ACQUIRED !!! (main process)");
} else {
    debug("DID NOT GOT THE LOCK !!!, so this a cli command and need to exit now");
    app.exit(0);
}
// When gotTheLock is true :
//  the app is typically launched with the GUI,
//
// when gotTheLock is false :
//  the app normally exits immediately, but in our case,
//  the pure-CLI (no GUI) code is executed to report CLI message into process.stdout/stderr,
//  and then exits.
//  The second-instance event is still received, but the argv is ignored for the CLI,
//  as it has already been executed by the "second instance" itself (see CLI dispatch).

// TODO: check electron app.getPath('logs') instead
// From electron docs: https://www.electronjs.org/docs/latest/api/app#appgetpathname
// if is called without called app.setAppLogsPath() being called first, a default log directory will be created equivalent to calling app.setAppLogsPath() without a path parameter.
const folderPath = path.join(
    USER_DATA_FOLDER,
    !FORCE_PROD_DB_IN_DEV && (__TH__IS_DEV__ || __TH__IS_CI__) ? "app-logs-dev" : "app-logs",
);
const PROCESS_LOGS = "processLogs.txt";
const appLogs = path.join(
    folderPath,
    PROCESS_LOGS,
);

if (!fs.existsSync(folderPath)) {
    fs.mkdirSync(folderPath);
}

let __appStarted = false;
let __returnCode = 0;
let __pendingCmd = 0;

const createStoreFromDiWithCliSettings = async (sharedComputer: boolean): Promise<Store<RootState>> => {
    const store = await createStoreFromDi();
    if (sharedComputer) {
        // The command-line flag is a runtime override: it forces the mode without persisting the lock itself.
        debug("CLI shared computer mode forced");
        store.dispatch(settingsActions.lcpAutoDeleteExpiredPublicationsForced.build(true));
    }
    return store;
};

const handleOpds = async (command: Extract<CliParseResult, { kind: "opds" }>) => {

    debug("CLI opds import", command);

    const store = await createStoreFromDiWithCliSettings(command.sharedComputer);
    const sagaMiddleware = diMainGet("saga-middleware");
    __pendingCmd++;

    try {
        const { title, url, favorite } = command;
        const hostname = (new URL(url)).hostname;
        if (hostname) {

            const sagaMiddleware = diMainGet("saga-middleware");
            const opdsApi = diMainGet("opds-api");

            const feed = await sagaMiddleware.run(opdsApi.addFeed, { title, url, favorite }).toPromise();
            process.stdout.write("OPDS import done : " + JSON.stringify(feed) + EOL);

        } else {
            process.stderr.write("OPDS URL not valid, exit with code 1" + EOL);
            __returnCode = 1;
        }

    } catch (e) {
        debug("CLI OPDS ERROR", e);
        __returnCode = 1;
    } finally {
        __pendingCmd--;
    }

    if (!__appStarted && __pendingCmd <= 0 && !closeProcessLock.isLock) {

        await sagaMiddleware.run(needToPersistFinalState, store.getState() as Partial<PersistRootState>).toPromise();
        app.exit(__returnCode);
        return ;
    }
};

const handleImport = async (command: Extract<CliParseResult, { kind: "import" }>) => {

    debug("CLI import publication", command);

    const store = await createStoreFromDiWithCliSettings(command.sharedComputer);
    const sagaMiddleware = diMainGet("saga-middleware");
    __pendingCmd++;

    try {

        const pathArray = globSync(command.path, {
            absolute: true,
            realpath: true,
        }) || [];
        const filePathArrayResolved = pathArray.length ? pathArray : command.path;

        debug(pathArray, command.path, filePathArrayResolved);
        debug("cliImport", filePathArrayResolved);

        // import a publication from local path
        const filePathArray = Array.isArray(filePathArrayResolved) ? filePathArrayResolved : [filePathArrayResolved];

        const pubApi = diMainGet("publication-api");
        for (const fp of filePathArray) {

            const ext = path.extname(fp);
            const isPDF = isAcceptedExtension("pdf", ext);
            if (isPDF) {
                process.stderr.write("import PDF from CLI is not allowed: " + fp + EOL);
                __returnCode = 1;
                continue;
            }

            debug("cliImport filePath in filePathArray: ", fp);
            const pubViews = await sagaMiddleware.run(pubApi.importFromFs, fp, false /* willBeImmediatelyFollowedByOpen */).toPromise<PublicationView[]>();
            if (pubViews?.length) {
                process.stdout.write("import success: " + fp + EOL);
            } else {
                process.stderr.write("import failed: " + fp + EOL);
                __returnCode = 1;
            }
        }

        process.stdout.write("import(s) done." + EOL);

    } catch (e) {
        debug("CLI IMPORT ERROR", e);
        __returnCode = 1;
    } finally {
        __pendingCmd--;
    }

    if (!__appStarted && __pendingCmd <= 0 && !closeProcessLock.isLock) {

        await sagaMiddleware.run(needToPersistFinalState, store.getState() as Partial<PersistRootState>).toPromise();
        app.exit(__returnCode);
        return ;
    }
};

const handleRead = async (command: Extract<CliParseResult, { kind: "read" }>) => {

    debug("CLI read", command);
    __appStarted = true;
    await Promise.all([
        createStoreFromDiWithCliSettings(command.sharedComputer).then((store) => store.dispatch(appActions.initRequest.build())),
        app.whenReady(),
    ]);

    if (command.title) {
        const openTitleFromCliChannel = getOpenTitleFromCliChannel();
        openTitleFromCliChannel.put(command.title);
    }
};

const handleDefault = async (command: Extract<CliParseResult, { kind: "default" }>) => {

    let dump = "#############################################\n";
    dump += "Default command start parsing:\n";
    dump += `Date: ${(new Date()).toISOString()}\n`;

    __appStarted = true;
    await Promise.all([
        createStoreFromDiWithCliSettings(command.sharedComputer).then((store) => store.dispatch(appActions.initRequest.build())),
        app.whenReady(),
    ]);

    const pathArgv = command.paths;
    dump += `argv: ${JSON.stringify(command)}\n`;
    debug("lauch command", command);

    if (pathArgv.length > 0) {

        debug("open arg requested", pathArgv);
        dump += `pathArgv found: ${JSON.stringify(pathArgv)}\n`;

        // pathArgv can be an url with deepLinkInvocation in windows
        // https://github.com/oikonomopo/electron-deep-linking-mac-win
        //
        // handle opds:// thorium:// https:// http://
        // to add the feed and open it
        const urlOrFilePath = pathArgv[0];
        if (isOpenUrl(urlOrFilePath)) {
            const url = urlOrFilePath;

            debug("Need to import/open an URL : ", url);
            setOpenUrl(url);
            dump += `open the url: ${url}\n`;
        } else {
            debug("not an url or file path");
            dump += `pathArgv[0]="${pathArgv[0]}" is not an url or file path\n`;
            // not an URL
            const openFileFromCliChannel = getOpenFileFromCliChannel();
            dump += `pathArgvArray = ${JSON.stringify(pathArgv)}\n`;
            for (const pathArgvName of pathArgv) {

                const pathArgvNameResolve = path.resolve(pathArgvName);
                debug(`Push (${pathArgvNameResolve}) to openFileFromCliChannel`);
                dump += `Push (${pathArgvNameResolve}) to openFileFromCliChannel\n`;
                openFileFromCliChannel.put(pathArgvNameResolve);
            }
        }

    } else {
        debug("pathArgv not defined");
        dump += "pathArgv not defined\n";
    }
    dump += "$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$44\n";
    appendFileSyncWithRotation(appLogs, dump);
};

const failCli = (message: string) => {
    if (!app.isReady()) {
        process.stdout.write(`${message}\n`);
        app.exit(1);
        return ;
    }
};

const dispatchCli = async (parsed: CliParseResult): Promise<void> => {
    switch (parsed.kind) {
        case "help":
        case "version":
        case "completion":
            process.stdout.write(parsed.output);
            return process.exit(0);
        case "error":
            failCli(parsed.message);
            return ;
        case "opds":
            await handleOpds(parsed);
            return ;
        case "import":
            await handleImport(parsed);
            return ;
        case "read":
            await handleRead(parsed);
            return ;
        case "default":
            await handleDefault(parsed);
            return ;
    }
};

/**
 * main entry of thorium
 * @param main main function to exec
 * @param processArgv process.argv
 */
export function commandLineMainEntry(
    processArgv = process.argv,
) {
    debug("process.argv", process.argv);
    debug("process.env", process.env);

    if (!__TH__IS_DEV__ && __TH__IS_PACKAGED__ && !__TH__IS_CI__) {
        // https://nodejs.org/fr/docs/guides/debugging-getting-started/#enable-inspector
        // SIGUSR1

        // https://www.electronjs.org/docs/latest/api/environment-variables
        const unsafeEnv = findUnsafeEnv(process.env);
        if (unsafeEnv) {
            debug("unsafe env", unsafeEnv);
            process.stdout.write(`${unsafeEnv}${EOL}`);
            app.exit(0);
            return;
        }

        // --user-data-dir
        // Just as an additional data point (not an official recommendation at this stage, as we need to explore possible bugs):
        // There is a `--user-data-dir` command line argument for Chromium ( https://chromium.googlesource.com/chromium/src/+/HEAD/docs/user_data_dir.md )
        // It works on MacOS (tested with `rm -rf ~/Desktop/th-tmp ; mkdir -p ~/Desktop/th-tmp ; /Applications/Thorium.app/Contents/MacOS/Thorium --user-data-dir=/Users/ME/Desktop/th-tmp`)
        // It also works in development mode (tested with `rm -rf ~/Desktop/th-tmp ; mkdir -p ~/Desktop/th-tmp ; node_modules/.bin/electron . --user-data-dir=/Users/ME/Desktop/th-tmp`)
        // It was reported working on Windows too.
        //
        // TODO: explore ramifications with `src/main/storage/publication-storage.ts` https://github.com/edrlab/thorium-reader/pull/3529
        // ... and potentially `src/main/storage/publication-storage.ts` in the future.
        //
        // https://www.electronjs.org/docs/latest/api/command-line-switches
        const unsafeArg = findUnsafeCliArg(process.argv);
        if (unsafeArg) {
            debug("unsafe arg", unsafeArg);
            app.exit(0);
            return;
        }
    }
    let dump = "#############################################\n";
    dump += "Commend Line Parsing start:\n";
    dump += `Date: ${(new Date()).toISOString()}\n`;

    const parsed = parseCliArgs(processArgv, { isPackaged: __TH__IS_PACKAGED__ });

    debug("processArgv", processArgv, "parsed", parsed);

    dump += `argvParsed: ${JSON.stringify(parsed)}\n`;

    Promise.resolve(dispatchCli(parsed)).then((v) => { debug(v); }).catch((err) => { debug("CLI ERROR !!!!!", err); });

    dump += "$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$44\n";
    appendFileSyncWithRotation(appLogs, dump);
}

// Catch all unhandled rejection promise from CLI command
let __exitPhase = false;
process.on("unhandledRejection", (err) => {
    if (__exitPhase) {
        return ;
    }
    __exitPhase = true;
    const message = `${err}`;
    process.stderr.write(message);
    if (__appStarted) {
        dialog.showErrorBox("THORIUM ERROR", message);
    }
    app.exit(1);
});
