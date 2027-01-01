// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import fetchCookie from "fetch-cookie";
import debug_ from "debug";

// TypeScript GO:
// The current file is a CommonJS module whose imports will produce 'require' calls;
// however, the referenced file is an ECMAScript module and cannot be imported with 'require'.
// Consider writing a dynamic 'import("...")' call instead.
// To convert this file to an ECMAScript module, change its file extension to '.mts',
// or add the field `"type": "module"` to 'package.json'.
// @__ts-expect-error TS1479 (with TypeScript tsc ==> TS2578: Unused '@ts-expect-error' directive)
// e__slint-disable-next-line @typescript-eslint/ban-ts-comment
// @__ts-ignore TS1479
import nodeFetch from "node-fetch";

import {
    getSafeStorageFilePath,
    quarantinePersistFile,
    readPersistFile,
    removePersistFile,
    writePersistFile,
} from "readium-desktop/main/fs/persistCrypto";
import { CookieJar } from "tough-cookie";

import { cookiejarFilePath } from "../di";

// Logger
const filename_ = "readium-desktop:main/network/fetch";
const debug = debug_(filename_);

let fetchLocal: typeof nodeFetch;
let cookieJar: CookieJar;
let cookieJarUnreadable = false;

const CONFIGREPOSITORY_COOKIEJAR = "CONFIGREPOSITORY_COOKIEJAR";

const isValidCookieJar = (data: string): boolean => {
    try {
        CookieJar.deserializeSync(data);
        return true;
    } catch {
        return false;
    }
};

export const removeCookiesFromHost = async (host: string) => {
    if (!cookieJar || cookieJarUnreadable) {
        fetchLocal = await fetchFactory();
    }
    if (cookieJar) {
        const cookiesFromDomain = await cookieJar.store.findCookies(host, null);
        if (cookiesFromDomain?.length) {
            debug("FOUND COOKIES FROM", host);
            debug(JSON.stringify(cookiesFromDomain));
            await cookieJar.store.removeCookies(host, null);

            const p = cookiesFromDomain.map(async (cookie) => {
                const domain = cookie["domain"];
                if (domain) {

                    await cookieJar.store.removeCookies(domain, null);
                    const cookiesFromDomainRemoved = await cookieJar.store.findCookies(domain, null);
                    if (cookiesFromDomainRemoved?.length) {
                        debug("COOKIE NOT REMOVED for this domain:", domain);
                        debug(JSON.stringify(cookiesFromDomainRemoved));
                    } else {
                        debug("COOKIE REMOVED for this domain:", domain);
                    }
                }

            });
            try {
                await Promise.all(p);
            } catch {
                // ignore
            }

            const cookiesFromDomainRemoved = await cookieJar.store.findCookies(host, null);
            if (cookiesFromDomainRemoved?.length) {
                debug("COOKIE NOT REMOVED");
                debug(JSON.stringify(cookiesFromDomainRemoved));
            } else {
                debug("COOKIE REMOVED");
            }

        } else {
            debug("NO COOKIES FOUND FROM ", host);
        }

        if (!cookieJarUnreadable) {
            const str = JSON.stringify(cookieJar.serializeSync());
            await writePersistFile(cookiejarFilePath, CONFIGREPOSITORY_COOKIEJAR, str, { removeLegacy: true });
        }
    }
};


export const cleanCookieJar = async () => {

    if (cookieJar) {
        await cookieJar.removeAllCookies();
    }
    cookieJarUnreadable = false;
    await removePersistFile(cookiejarFilePath);
};

// src/main/redux/sagas/app.ts
export const fetchCookieJarPersistence = async () => {

    if (cookieJarUnreadable) {
        fetchLocal = await fetchFactory();
    }
    if (!cookieJar || cookieJarUnreadable) {
        return;
    }

    const str = JSON.stringify(cookieJar.serializeSync());
    return await writePersistFile(cookiejarFilePath, CONFIGREPOSITORY_COOKIEJAR, str);
};

const mergeCookieJars = (currentCookieJar: CookieJar, loadedCookieJar: CookieJar): CookieJar => {
    const serialized = loadedCookieJar.serializeSync();
    const cookies = new Map<string, (typeof serialized.cookies)[number]>();
    for (const cookie of serialized.cookies) {
        cookies.set(`${cookie.domain}|${cookie.path}|${cookie.key}`, cookie);
    }
    for (const cookie of currentCookieJar.serializeSync().cookies) {
        cookies.set(`${cookie.domain}|${cookie.path}|${cookie.key}`, cookie);
    }
    serialized.cookies = [...cookies.values()];
    return CookieJar.deserializeSync(serialized);
};

const fetchFactory = async () => {

    const result = await readPersistFile(cookiejarFilePath, CONFIGREPOSITORY_COOKIEJAR, isValidCookieJar);
    if (result.status === "unreadable") {
        debug("fetchFactory: unreadable cookie jar");
        cookieJarUnreadable = true;
    } else if (result.status === "missing") {
        cookieJarUnreadable = false;
    } else if (result.status === "ok") {
        try {
            const loadedCookieJar = CookieJar.deserializeSync(result.data);
            cookieJar = cookieJar ? mergeCookieJars(cookieJar, loadedCookieJar) : loadedCookieJar;
            cookieJarUnreadable = false;
        } catch (e) {
            debug("fetchFactory: failed to deserialize cookie jar", e);
            try {
                await quarantinePersistFile(getSafeStorageFilePath(cookiejarFilePath));
                cookieJarUnreadable = false;
            } catch (quarantineError) {
                debug("fetchFactory: failed to quarantine corrupt cookie jar", quarantineError);
                cookieJarUnreadable = true;
            }
        }
    }

    // lazy global var init
    if (!cookieJar) {
        cookieJar = new CookieJar();
    }

    // ignoreError===true because https://github.com/edrlab/thorium-reader/issues/1424
    const _fetch = fetchCookie(nodeFetch as unknown as typeof fetch, cookieJar, true) as unknown as typeof nodeFetch;
    return _fetch;
};

export const absorbDBToJson = async () => {
    console.log("+++++ CookieJar absorbDBToJson ... ");
    fetchLocal = await fetchFactory();
    await fetchCookieJarPersistence();
};

export const fetchWithCookie =
    async (...arg: Parameters<typeof nodeFetch>) => {
        if (!fetchLocal || cookieJarUnreadable) {
            fetchLocal = await fetchFactory();
        }
        return fetchLocal(...arg);
    };
