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
    cleanupPersistFileRemnants,
    readPersistFile,
    removePersistFile,
    writePersistFile,
} from "readium-desktop/main/fs/persistCrypto";
import type { TPersistReadResult } from "readium-desktop/main/fs/persistCrypto";
import { withTimeout } from "readium-desktop/main/tools/withTimeout";
import { Cookie, CookieJar } from "tough-cookie";

import { cookiejarFilePath } from "../di";

// Logger
const filename_ = "readium-desktop:main/network/fetch";
const debug = debug_(filename_);

let fetchLocal: typeof nodeFetch | undefined;
let cookieJar: CookieJar;
let cookieJarUnreadable = false;
let cookieJarGeneration = 0;
let pendingCookieJarWipe = false;
let pendingCookieJarCleanup = false;
let cookieJarWipePromise: Promise<void> | undefined;
let fetchFactoryPromise: Promise<typeof nodeFetch> | undefined;
const pendingCookieDeletions = new Set<string>();
let cookieJarDeletionSidecarLoaded = false;
let cookieJarDeletionSidecarPersisted = false;

const CONFIGREPOSITORY_COOKIE_JAR_PENDING_DELETIONS = "CONFIGREPOSITORY_COOKIE_JAR_PENDING_DELETIONS";

const getCookieJarDeletionSidecarFilePath = (): string => `${cookiejarFilePath}.pending`;

const parseCookieJarDeletionSidecar = (data: string): string[] => {
    const parsed = JSON.parse(data);
    if (!Array.isArray(parsed) || !parsed.every((host) => typeof host === "string")) {
        throw new Error("invalid pending cookie deletion sidecar");
    }
    return parsed;
};

const isValidCookieJarDeletionSidecar = (data: string): boolean => {
    try {
        parseCookieJarDeletionSidecar(data);
        return true;
    } catch {
        return false;
    }
};

const writeCookieJarDeletionSidecar = async (): Promise<void> => {
    if (pendingCookieDeletions.size === 0) {
        return;
    }
    await writePersistFile(
        getCookieJarDeletionSidecarFilePath(),
        CONFIGREPOSITORY_COOKIE_JAR_PENDING_DELETIONS,
        JSON.stringify([...pendingCookieDeletions]),
        true,
    );
    cookieJarDeletionSidecarPersisted = true;
};

const removeCookieJarDeletionSidecar = async (): Promise<void> => {
    if (cookieJarDeletionSidecarPersisted) {
        await removePersistFile(getCookieJarDeletionSidecarFilePath());
        cookieJarDeletionSidecarPersisted = false;
    }
};

const deleteCookieJarDeletionSidecar = async (): Promise<void> => {
    await removePersistFile(getCookieJarDeletionSidecarFilePath());
    cookieJarDeletionSidecarPersisted = false;
    cookieJarDeletionSidecarLoaded = true;
};

const syncCookieJarDeletionSidecar = async (): Promise<void> => {
    if (pendingCookieDeletions.size > 0) {
        await writeCookieJarDeletionSidecar();
        return;
    }
    await removeCookieJarDeletionSidecar();
};

const loadCookieJarDeletionSidecar = async (generation: number, deadline?: number): Promise<boolean> => {
    if (cookieJarDeletionSidecarLoaded) {
        return true;
    }
    const result = await readPersistFile(
        getCookieJarDeletionSidecarFilePath(),
        CONFIGREPOSITORY_COOKIE_JAR_PENDING_DELETIONS,
        isValidCookieJarDeletionSidecar,
        deadline,
    );
    if (generation !== cookieJarGeneration) {
        cookieJarDeletionSidecarLoaded = true;
        return true;
    }
    if (result.status === "unreadable") {
        debug("loadCookieJarDeletionSidecar: unreadable sidecar");
        return false;
    }
    if (result.status === "ok") {
        for (const host of parseCookieJarDeletionSidecar(result.data)) {
            pendingCookieDeletions.add(host);
        }
        if (pendingCookieDeletions.size > 0) {
            cookieJarDeletionSidecarPersisted = true;
        }
    }
    cookieJarDeletionSidecarLoaded = true;
    return true;
};

const createCookieFetch = (jar: CookieJar): typeof nodeFetch =>
    // ignoreError===true because https://github.com/edrlab/thorium-reader/issues/1424
    fetchCookie(nodeFetch as unknown as typeof fetch, jar, true) as unknown as typeof nodeFetch;

const waitForCookieJarWipe = async () => {
    while (cookieJarWipePromise !== undefined) {
        const wipe = cookieJarWipePromise;
        try {
            await wipe;
        } catch (e) {
            debug("waitForCookieJarWipe: in-flight wipe failed", e);
        }
        if (cookieJarWipePromise === wipe) {
            return;
        }
    }
};

const CONFIGREPOSITORY_COOKIEJAR = "CONFIGREPOSITORY_COOKIEJAR";

const isValidCookieJar = (data: string): boolean => {
    try {
        CookieJar.deserializeSync(data);
        return true;
    } catch {
        return false;
    }
};

const removeCookiesFromJar = async (jar: CookieJar, host: string) => {
    const cookiesFromDomain = await jar.store.findCookies(host, null);
    if (cookiesFromDomain?.length) {
        debug("FOUND COOKIES FROM", host);
        debug(JSON.stringify(cookiesFromDomain));
        await jar.store.removeCookies(host, null);

        const p = cookiesFromDomain.map(async (cookie) => {
            const domain = cookie["domain"];
            if (domain) {

                await jar.store.removeCookies(domain, null);
                const cookiesFromDomainRemoved = await jar.store.findCookies(domain, null);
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

        const cookiesFromDomainRemoved = await jar.store.findCookies(host, null);
        if (cookiesFromDomainRemoved?.length) {
            debug("COOKIE NOT REMOVED");
            debug(JSON.stringify(cookiesFromDomainRemoved));
        } else {
            debug("COOKIE REMOVED");
        }

    } else {
        debug("NO COOKIES FOUND FROM ", host);
    }
};

const removeCookiesFromHostUnsafe = async (host: string) => {
    await waitForCookieJarWipe();
    let generation = cookieJarGeneration;
    if (!cookieJar || cookieJarUnreadable) {
        const factoryFetch = await fetchFactory();
        if (generation === cookieJarGeneration) {
            fetchLocal = factoryFetch;
        }
    }
    if (generation !== cookieJarGeneration) {
        return;
    }
    if (cookieJar) {
        const currentJar = cookieJar;
        await removeCookiesFromJar(currentJar, host);
        if (generation !== cookieJarGeneration) {
            return;
        }
        // Install a fresh jar so in-flight responses cannot write removed cookies back.
        const isolatedJar = CookieJar.deserializeSync(JSON.stringify(currentJar.serializeSync()));
        await removeCookiesFromJar(isolatedJar, host);
        if (generation !== cookieJarGeneration) {
            return;
        }
        cookieJarGeneration++;
        generation = cookieJarGeneration;
        cookieJar = isolatedJar;
        fetchLocal = cookieJarUnreadable ? undefined : createCookieFetch(isolatedJar);
        pendingCookieDeletions.add(host);
        if (cookieJarUnreadable) {
            try {
                await writeCookieJarDeletionSidecar();
            } catch (sidecarError) {
                debug("removeCookiesFromHostUnsafe: failed to persist pending deletion sidecar", sidecarError);
            }
            throw new Error(`Cookie jar is unreadable; cannot persist cookie removal for ${host}`);
        }
        const str = JSON.stringify(isolatedJar.serializeSync());
        // Explicit cookie removal must not remain recoverable in legacy backups.
        try {
            await writePersistFile(cookiejarFilePath, CONFIGREPOSITORY_COOKIEJAR, str, true);
        } catch (e) {
            try {
                await writeCookieJarDeletionSidecar();
            } catch (sidecarError) {
                debug("removeCookiesFromHostUnsafe: failed to persist pending deletion sidecar", sidecarError);
            }
            throw e;
        }
        if (generation === cookieJarGeneration) {
            pendingCookieDeletions.delete(host);
            pendingCookieJarWipe = false;
            pendingCookieJarCleanup = false;
            try {
                await syncCookieJarDeletionSidecar();
            } catch (syncError) {
                debug("removeCookiesFromHostUnsafe: failed to sync pending deletion sidecar", syncError);
            }
        }
    }
};

let cookieJarRemovalQueue: Promise<void> = Promise.resolve();

export const removeCookiesFromHost = (host: string): Promise<void> => {
    const removal = cookieJarRemovalQueue.then(() => removeCookiesFromHostUnsafe(host));
    cookieJarRemovalQueue = removal.then(
        (): void => undefined,
        (): void => undefined,
    );
    return removal;
};


export const cleanCookieJar = async () => {

    cookieJarGeneration++;
    const generation = cookieJarGeneration;
    const previousCookieJar = cookieJar;
    cookieJar = new CookieJar();
    fetchLocal = undefined;
    pendingCookieJarWipe = true;
    const wipe = (async () => {
        if (previousCookieJar) {
            await previousCookieJar.removeAllCookies();
        }
        pendingCookieDeletions.clear();
        cookieJarUnreadable = false;
        let wipeError: unknown;
        try {
            await removePersistFile(cookiejarFilePath);
        } catch (e) {
            wipeError = e;
        }
        try {
            await deleteCookieJarDeletionSidecar();
        } catch (e) {
            wipeError ??= e;
        }
        if (wipeError) {
            throw wipeError;
        }
        if (generation === cookieJarGeneration) {
            pendingCookieJarWipe = false;
            pendingCookieJarCleanup = false;
        }
    })();
    cookieJarWipePromise = wipe;
    try {
        await wipe;
    } catch (e) {
        if (generation === cookieJarGeneration) {
            pendingCookieJarCleanup = true;
        }
        throw e;
    } finally {
        if (cookieJarWipePromise === wipe) {
            cookieJarWipePromise = undefined;
        }
        if (generation === cookieJarGeneration && !cookieJarUnreadable) {
            fetchLocal = createCookieFetch(cookieJar);
        }
    }
};

// src/main/redux/sagas/app.ts
export const fetchCookieJarPersistence = async (deadline?: number) => {
    await waitForCookieJarWipe();
    const generation = cookieJarGeneration;
    if (pendingCookieJarWipe) {
        await removePersistFile(cookiejarFilePath);
        await deleteCookieJarDeletionSidecar();
        if (generation !== cookieJarGeneration) {
            return;
        }
        pendingCookieJarWipe = false;
        pendingCookieJarCleanup = false;
    } else if (pendingCookieJarCleanup) {
        await cleanupPersistFileRemnants(cookiejarFilePath);
        await deleteCookieJarDeletionSidecar();
        if (generation !== cookieJarGeneration) {
            return;
        }
        pendingCookieJarCleanup = false;
    }
    if (cookieJarUnreadable) {
        const factoryFetch = await fetchFactory(deadline);
        if (generation !== cookieJarGeneration) {
            return;
        }
        if (factoryFetch) {
            fetchLocal = factoryFetch;
        } else if (pendingCookieDeletions.size > 0 && !cookieJarDeletionSidecarPersisted) {
            await writeCookieJarDeletionSidecar();
        }
    }
    if (generation !== cookieJarGeneration) {
        return;
    }
    if (!cookieJar || cookieJarUnreadable) {
        return;
    }

    const str = JSON.stringify(cookieJar.serializeSync());
    const pendingDeletions = [...pendingCookieDeletions];
    if (pendingDeletions.length > 0) {
        try {
            await writePersistFile(cookiejarFilePath, CONFIGREPOSITORY_COOKIEJAR, str, true);
        } catch (e) {
            try {
                await writeCookieJarDeletionSidecar();
            } catch (sidecarError) {
                debug("fetchCookieJarPersistence: failed to persist pending deletion sidecar", sidecarError);
            }
            throw e;
        }
        if (generation === cookieJarGeneration) {
            for (const host of pendingDeletions) {
                pendingCookieDeletions.delete(host);
            }
            await syncCookieJarDeletionSidecar();
        }
        return;
    }
    await writePersistFile(cookiejarFilePath, CONFIGREPOSITORY_COOKIEJAR, str);
};

type TCookieStoreFind = (
    domain: string | null,
    path: string | null,
    key: string | null,
    callback: (err: Error | null, cookie?: Cookie) => void,
) => Promise<Cookie | undefined> | void;

type TCookieStorePut = (
    cookie: Cookie,
    callback: (err: Error | null) => void,
) => Promise<void> | void;

const putCookieIfAbsent = (jar: CookieJar, cookie: Cookie, allowRetry: boolean): Promise<void> =>
    new Promise<void>((resolve, reject) => {
        let settled = false;
        let findHandled = false;
        const succeed = () => {
            if (!settled) {
                settled = true;
                resolve();
            }
        };
        const fail = (err: unknown) => {
            if (!settled) {
                settled = true;
                reject(err);
            }
        };
        const put = () => {
            const result = (jar.store.putCookie as unknown as TCookieStorePut)(
                cookie,
                (err) => err ? fail(err) : succeed(),
            );
            if (result && typeof result.then === "function") {
                result.then(succeed, fail);
            }
        };
        const handleFound = (err: Error | null | undefined, existingCookie?: Cookie) => {
            if (findHandled || settled) {
                return;
            }
            findHandled = true;
            if (err) {
                fail(err);
                return;
            }
            if (existingCookie) {
                succeed();
                return;
            }
            if (allowRetry) {
                putCookieIfAbsent(jar, cookie, false).then(succeed, fail);
                return;
            }
            put();
        };
        let result: Promise<Cookie | undefined> | void;
        try {
            result = (jar.store.findCookie as unknown as TCookieStoreFind)(
                cookie.domain, cookie.path, cookie.key, handleFound,
            );
        } catch (err) {
            fail(err);
            return;
        }
        if (result && typeof result.then === "function") {
            result.then((existingCookie) => handleFound(undefined, existingCookie), fail);
        }
    });

const importCookies = async (
    targetCookieJar: CookieJar,
    loadedCookieJar: CookieJar,
    generation: number,
): Promise<void> => {
    const loadedCookies = await loadedCookieJar.store.getAllCookies();
    for (const cookie of loadedCookies) {
        if (generation !== cookieJarGeneration) {
            return;
        }
        await putCookieIfAbsent(targetCookieJar, cookie, true);
        if (generation !== cookieJarGeneration) {
            return;
        }
    }
};

const fetchFactoryUnsafe = async (generation: number, deadline?: number): Promise<typeof nodeFetch> => {

    const wasUnreadable = cookieJarUnreadable;
    const deletionSidecarReadable = await loadCookieJarDeletionSidecar(generation, deadline);
    let result: TPersistReadResult;
    if (!deletionSidecarReadable) {
        result = { status: "unreadable" };
    } else if (pendingCookieJarWipe) {
        if (generation === cookieJarGeneration) {
            try {
                await removePersistFile(cookiejarFilePath);
                await deleteCookieJarDeletionSidecar();
                if (generation === cookieJarGeneration) {
                    pendingCookieJarWipe = false;
                    pendingCookieJarCleanup = false;
                }
            } catch (e) {
                debug("fetchFactory: failed to retry pending cookie jar wipe", e);
            }
        }
        result = { status: "missing" };
    } else {
        result = await readPersistFile(cookiejarFilePath, CONFIGREPOSITORY_COOKIEJAR, isValidCookieJar, deadline);
    }
    if (generation !== cookieJarGeneration) {
        debug("fetchFactory: cookie jar cleaned while loading");
    } else if (result.status === "unreadable") {
        debug("fetchFactory: unreadable cookie jar");
        cookieJarUnreadable = true;
    } else if (result.status === "missing") {
        cookieJarUnreadable = false;
    } else if (result.status === "ok") {
        if (generation === cookieJarGeneration) {
            const loadedCookieJar = CookieJar.deserializeSync(result.data);
            // Drop stale cookies for logged-out hosts from the loaded copy before
            // merging, so newer in-memory cookies survive recovery.
            for (const host of pendingCookieDeletions) {
                if (generation !== cookieJarGeneration) {
                    break;
                }
                await removeCookiesFromJar(loadedCookieJar, host);
            }
            if (generation === cookieJarGeneration) {
                if (cookieJar) {
                    // Mutate the existing jar so in-flight fetch-cookie wrappers see recovered cookies.
                    await importCookies(cookieJar, loadedCookieJar, generation);
                } else {
                    cookieJar = loadedCookieJar;
                }
                if (generation === cookieJarGeneration) {
                    cookieJarUnreadable = false;
                }
            }
        }
    }

    // lazy global var init
    if (!cookieJar) {
        cookieJar = new CookieJar();
    }

    if (generation === cookieJarGeneration && !cookieJarUnreadable && !pendingCookieJarWipe) {
        const pendingDeletions = [...pendingCookieDeletions];
        const shouldPersist = wasUnreadable || pendingDeletions.length > 0;
        if (shouldPersist) {
            try {
                const str = JSON.stringify(cookieJar.serializeSync());
                await writePersistFile(
                    cookiejarFilePath,
                    CONFIGREPOSITORY_COOKIEJAR,
                    str,
                    pendingDeletions.length > 0,
                );
                if (generation === cookieJarGeneration) {
                    for (const host of pendingDeletions) {
                        pendingCookieDeletions.delete(host);
                    }
                    await syncCookieJarDeletionSidecar();
                }
            } catch (e) {
                debug("fetchFactory: failed to persist pending cookie changes", e);
                if (pendingCookieDeletions.size > 0) {
                    try {
                        await writeCookieJarDeletionSidecar();
                    } catch (sidecarError) {
                        debug("fetchFactory: failed to persist pending deletion sidecar", sidecarError);
                    }
                }
            }
        }
    }

    return createCookieFetch(cookieJar);
};

const fetchFactory = async (deadline?: number): Promise<typeof nodeFetch | undefined> => {
    await waitForCookieJarWipe();
    if (fetchFactoryPromise === undefined) {
        const generation = cookieJarGeneration;
        fetchFactoryPromise = fetchFactoryUnsafe(generation, deadline)
            .finally(() => {
                fetchFactoryPromise = undefined;
            });
    }
    const factoryPromise = fetchFactoryPromise;
    if (deadline === undefined) {
        return factoryPromise;
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
        debug("fetchFactory: deadline expired before cookie jar read");
        return undefined;
    }
    const factoryFetch = await withTimeout(factoryPromise, remainingMs);
    if (!factoryFetch) {
        debug("fetchFactory: timed out waiting for cookie jar read");
    }
    return factoryFetch;
};

export const absorbDBToJson = async () => {
    console.log("+++++ CookieJar absorbDBToJson ... ");
    try {
        await waitForCookieJarWipe();
        const generation = cookieJarGeneration;
        const factoryFetch = await fetchFactory();
        if (generation === cookieJarGeneration) {
            fetchLocal = factoryFetch;
        }
    } catch (e) {
        debug("absorbDBToJson: failed to initialize cookie jar", e);
    }
};

export const fetchWithCookie =
    async (...arg: Parameters<typeof nodeFetch>) => {
        while (true) {
            await waitForCookieJarWipe();
            const generation = cookieJarGeneration;
            if (!fetchLocal || cookieJarUnreadable) {
                const factoryFetch = await fetchFactory();
                if (generation !== cookieJarGeneration) {
                    continue;
                }
                fetchLocal = factoryFetch;
            }
            const fetchImpl = fetchLocal;
            if (!fetchImpl) {
                continue;
            }
            return fetchImpl(...arg);
        }
    };
