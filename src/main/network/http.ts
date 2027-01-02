// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

// TypeScript GO:
// The current file is a CommonJS module whose imports will produce 'require' calls;
// however, the referenced file is an ECMAScript module and cannot be imported with 'require'.
// Consider writing a dynamic 'import("...")' call instead.
// To convert this file to an ECMAScript module, change its file extension to '.mts',
// or add the field `"type": "module"` to 'package.json'.
// @__ts-expect-error TS1479 (with TypeScript tsc ==> TS2578: Unused '@ts-expect-error' directive)
// e__slint-disable-next-line @typescript-eslint/ban-ts-comment
// @__ts-ignore TS1479
import timeoutSignal from "timeout-signal";

import { LRUCache } from "lru-cache";
import debug_ from "debug";
import * as http from "node:http";
import * as https from "node:https";

// TypeScript GO:
// The current file is a CommonJS module whose imports will produce 'require' calls;
// however, the referenced file is an ECMAScript module and cannot be imported with 'require'.
// Consider writing a dynamic 'import("...")' call instead.
// To convert this file to an ECMAScript module, change its file extension to '.mts',
// or add the field `"type": "module"` to 'package.json'.
// @__ts-expect-error TS1479 (with TypeScript tsc ==> TS2578: Unused '@ts-expect-error' directive)
// e__slint-disable-next-line @typescript-eslint/ban-ts-comment
// @__ts-ignore TS1479
import nodeFetch, { AbortError, Headers, RequestInit, Response } from "node-fetch";

import {
    IHttpGetResult, THttpGetCallback, THttpOptions, THttpResponse,
} from "readium-desktop/common/utils/http";
import {
    cleanupPersistFileRemnants,
    readPersistFile,
    removePersistFile,
    writePersistFile,
} from "readium-desktop/main/fs/persistCrypto";
import { createOpdsPkceRefreshTokenRequest } from "readium-desktop/main/network/opdsPkce";
import { withTimeout } from "readium-desktop/main/tools/withTimeout";
import { tryCatch, tryCatchSync } from "readium-desktop/utils/tryCatch";
import { contentTypeisApiProblem, parseContentType } from "readium-desktop/utils/contentType";

import { diMainGet, opdsAuthFilePath } from "../di";
import { fetchWithCookie } from "./fetch";
import { digestAuthentication, parseDigestString} from "readium-desktop/utils/digest";
import { ProxyAgent } from "./proxy-agent";
import { availableLanguages } from "readium-desktop/common/services/translator";
import { opdsActions } from "readium-desktop/common/redux/actions";

// https://github.com/edrlab/thorium-reader/issues/3566#issuecomment-4501072922
// https://github.com/electron/electron/issues/45674#issuecomment-3474002008
import * as tls from "node:tls";
// import * as undici from "undici";
const TLS_CERTIFICATES = [...tls.getCACertificates("system"), ...tls.rootCertificates];
https.globalAgent.options.ca = TLS_CERTIFICATES;
// undici.setGlobalDispatcher(new undici.Agent({ connect: { ca: TLS_CERTIFICATES } }));

// Logger
const filename_ = "readium-desktop:main/http";
const debug = debug_(filename_);

const DEFAULT_HTTP_TIMEOUT = 30000;
const DEFAULT_AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT = 5000;

let authenticationToken: Record<string, IOpdsAuthenticationToken> = {};

// Redirect now handled internally, see https://github.com/valeriangalliat/fetch-cookie/blob/master/CHANGELOG.md#200---2022-02-17
//
// // https://github.com/node-fetch/node-fetch/blob/master/src/utils/is-redirect.js
// const redirectStatus = new Set([301, 302, 303, 307, 308]);
// /**
//  * Redirect code matching
//  *
//  * @param {number} code - Status code
//  * @return {boolean}
//  */
// const isRedirect = (code: number) => {
//     return redirectStatus.has(code);
// };

// 20 is fetch-cookie's default
// https://github.com/valeriangalliat/fetch-cookie#max-redirects
const MAX_FOLLOW_REDIRECT = 20;

const httpSetHeaderAuthorization =
    (type: string, credentials: string) => `${type} ${credentials}`;

const CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN = "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN";
const CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN_fn =
    (host: string) => `${CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN}.${Buffer.from(host).toString("base64")}`;

export interface IOpdsAuthenticationToken {
    id?: string;
    opdsAuthenticationUrl?: string; // application/opds-authentication+json
    refreshUrl?: string;
    authenticateUrl?: string;
    pkce?: boolean;
    accessToken?: string;
    refreshToken?: string;
    tokenType?: string;
    password?: string; // digest only
}

const OPDS_AUTHENTICATION_TOKEN_STRING_FIELDS = [
    "id",
    "opdsAuthenticationUrl",
    "refreshUrl",
    "authenticateUrl",
    "accessToken",
    "refreshToken",
    "tokenType",
    "password",
] as const;

const isOpdsAuthenticationToken = (value: unknown): value is IOpdsAuthenticationToken => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const record = value as Record<string, unknown>;
    return OPDS_AUTHENTICATION_TOKEN_STRING_FIELDS.every((field) =>
        typeof record[field] === "undefined" || typeof record[field] === "string")
        && (typeof record.pkce === "undefined" || typeof record.pkce === "boolean");
};

const parseAuthenticationTokenStorage = (data: string): Record<string, IOpdsAuthenticationToken> => {
    const parsed = JSON.parse(data);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("invalid OPDS authentication token storage");
    }
    const tokens: Record<string, IOpdsAuthenticationToken> = {};
    for (const [key, value] of Object.entries(parsed)) {
        if (key.startsWith(CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN)
            && isOpdsAuthenticationToken(value)) {
            tokens[key] = value;
        } else {
            debug("parseAuthenticationTokenStorage: ignoring invalid entry", key);
        }
    }
    return tokens;
};

const isValidAuthenticationTokenStorage = (data: string): boolean => {
    try {
        parseAuthenticationTokenStorage(data);
        return true;
    } catch {
        return false;
    }
};

const hasStoredAuthenticationToken = (token: IOpdsAuthenticationToken): boolean =>
    !!token.accessToken || !!token.refreshToken;

let authenticationTokenInitialized = false;
let authenticationTokenUnreadable = false;
let authenticationTokenInitPromise: Promise<boolean> | undefined;
let authenticationTokenGeneration = 0;
const pendingTokenDeletions = new Set<string>();
let authenticationTokenRevision = 0;
let persistedAuthenticationTokenRevision = 0;
let pendingAuthenticationTokenWipe = false;
let pendingAuthenticationTokenWipeRevision = 0;
let pendingAuthenticationTokenCleanup = false;
let authenticationTokenWipePromise: Promise<void> | undefined;
const tokenRevisions = new Map<string, number>();
const pendingAuthenticationTokenRefreshes = new Map<string, Promise<IOpdsAuthenticationToken | undefined>>();
let authenticationTokenDeletionSidecarLoaded = false;
let authenticationTokenDeletionSidecarPersisted = false;

const CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN_PENDING_DELETIONS =
    "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN_PENDING_DELETIONS";

const getAuthenticationTokenDeletionSidecarFilePath = (): string => `${opdsAuthFilePath}.pending`;

const parseAuthenticationTokenDeletionSidecar = (data: string): string[] => {
    const parsed = JSON.parse(data);
    if (!Array.isArray(parsed) || !parsed.every((id) => typeof id === "string")) {
        throw new Error("invalid pending OPDS authentication token deletion sidecar");
    }
    return parsed;
};

const isValidAuthenticationTokenDeletionSidecar = (data: string): boolean => {
    try {
        parseAuthenticationTokenDeletionSidecar(data);
        return true;
    } catch {
        return false;
    }
};

const writeAuthenticationTokenDeletionSidecar = async (): Promise<void> => {
    if (pendingTokenDeletions.size === 0) {
        return;
    }
    await writePersistFile(
        getAuthenticationTokenDeletionSidecarFilePath(),
        CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN_PENDING_DELETIONS,
        JSON.stringify([...pendingTokenDeletions]),
        true,
    );
    authenticationTokenDeletionSidecarPersisted = true;
};

const removeAuthenticationTokenDeletionSidecar = async (): Promise<void> => {
    if (authenticationTokenDeletionSidecarPersisted) {
        await removePersistFile(getAuthenticationTokenDeletionSidecarFilePath());
        authenticationTokenDeletionSidecarPersisted = false;
    }
};

const deleteAuthenticationTokenDeletionSidecar = async (): Promise<void> => {
    await removePersistFile(getAuthenticationTokenDeletionSidecarFilePath());
    authenticationTokenDeletionSidecarPersisted = false;
    authenticationTokenDeletionSidecarLoaded = true;
};

const syncAuthenticationTokenDeletionSidecar = async (): Promise<void> => {
    if (pendingTokenDeletions.size > 0) {
        await writeAuthenticationTokenDeletionSidecar();
        return;
    }
    await removeAuthenticationTokenDeletionSidecar();
};

const getTokenRevision = (id: string): number => tokenRevisions.get(id) || 0;

const bumpTokenRevision = (id: string): void => {
    tokenRevisions.set(id, getTokenRevision(id) + 1);
};

const persistAuthenticationTokenSnapshot = async (clearPendingWipe = pendingTokenDeletions.size > 0 || pendingAuthenticationTokenWipe): Promise<void> => {
    const generation = authenticationTokenGeneration;
    const revision = authenticationTokenRevision;
    const deletions = [...pendingTokenDeletions];
    const cleanupRemnants = deletions.length > 0 || pendingAuthenticationTokenCleanup;
    // Explicit credential removal and failed-wipe remnants must not remain
    // recoverable in legacy backups, without removing a live legacy fallback.
    try {
        await writePersistFile(
            opdsAuthFilePath,
            CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN,
            JSON.stringify(authenticationToken),
            cleanupRemnants,
        );
    } catch (e) {
        if (pendingTokenDeletions.size > 0) {
            try {
                await writeAuthenticationTokenDeletionSidecar();
            } catch (sidecarError) {
                debug("persistAuthenticationTokenSnapshot: failed to persist pending deletion sidecar", sidecarError);
            }
        }
        throw e;
    }
    if (generation === authenticationTokenGeneration && revision === authenticationTokenRevision) {
        persistedAuthenticationTokenRevision = revision;
        if (clearPendingWipe) {
            pendingAuthenticationTokenWipe = false;
            pendingAuthenticationTokenWipeRevision = 0;
        }
        pendingAuthenticationTokenCleanup = false;
        for (const id of deletions) {
            pendingTokenDeletions.delete(id);
        }
        await syncAuthenticationTokenDeletionSidecar();
    }
};

const hasPendingAuthenticationTokenPersistence = (): boolean =>
    authenticationTokenRevision > persistedAuthenticationTokenRevision
    || pendingTokenDeletions.size > 0
    || pendingAuthenticationTokenWipe
    || pendingAuthenticationTokenCleanup;

const authenticationTokenInitInternal = async (generation: number, deadline?: number): Promise<boolean> => {

    if (!authenticationTokenDeletionSidecarLoaded) {
        const sidecarResult = await readPersistFile(
            getAuthenticationTokenDeletionSidecarFilePath(),
            CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN_PENDING_DELETIONS,
            isValidAuthenticationTokenDeletionSidecar,
            deadline,
        );
        if (generation !== authenticationTokenGeneration) {
            return false;
        }
        if (sidecarResult.status === "unreadable") {
            authenticationTokenUnreadable = true;
            debug("authenticationTokenInit: unreadable pending deletion sidecar");
            return false;
        }
        if (sidecarResult.status === "ok") {
            for (const id of parseAuthenticationTokenDeletionSidecar(sidecarResult.data)) {
                pendingTokenDeletions.add(id);
            }
            if (pendingTokenDeletions.size > 0) {
                authenticationTokenDeletionSidecarPersisted = true;
            }
        }
        authenticationTokenDeletionSidecarLoaded = true;
    }

    const wasUnreadable = authenticationTokenUnreadable;
    const result = await readPersistFile(
        opdsAuthFilePath,
        CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN,
        isValidAuthenticationTokenStorage,
        deadline,
    );
    if (generation !== authenticationTokenGeneration) {
        return false;
    }
    if (result.status === "unreadable") {
        authenticationTokenUnreadable = true;
        debug("authenticationTokenInit: unreadable OPDS authentication token storage");
        return false;
    }

    let docs: Record<string, IOpdsAuthenticationToken> = {};
    if (result.status === "ok") {
        docs = parseAuthenticationTokenStorage(result.data);
    }

    // Tokenless login placeholders created while storage was unreadable must not
    // overwrite credentials recovered from disk.
    const pendingTokens = wasUnreadable
        ? Object.fromEntries(
            Object.entries(authenticationToken).filter(([, token]) => hasStoredAuthenticationToken(token)),
        )
        : undefined;
    const mergedTokens: Record<string, IOpdsAuthenticationToken> = {
        ...docs,
        ...(pendingTokens || {}),
    };
    for (const id of pendingTokenDeletions) {
        delete mergedTokens[id];
    }
    authenticationToken = mergedTokens;
    const hasPendingTokens = Object.keys(pendingTokens || {}).length > 0;
    const hasPendingDeletions = pendingTokenDeletions.size > 0;
    if (hasPendingTokens || hasPendingDeletions) {
        try {
            await persistAuthenticationTokenSnapshot(hasPendingDeletions);
        } catch (err) {
            debug("authenticationTokenInit: failed to persist pending token changes", err);
            if (generation === authenticationTokenGeneration) {
                authenticationTokenUnreadable = true;
            }
            return false;
        }
        if (generation !== authenticationTokenGeneration) {
            return false;
        }
    }
    authenticationTokenInitialized = true;
    authenticationTokenUnreadable = false;
    return true;

};

const authenticationTokenInit = async (deadline?: number): Promise<boolean> => {
    if (authenticationTokenInitialized) {
        return true;
    }
    if (authenticationTokenInitPromise === undefined) {
        const generation = authenticationTokenGeneration;
        authenticationTokenInitPromise = authenticationTokenInitInternal(generation, deadline)
            .finally(() => {
                authenticationTokenInitPromise = undefined;
            });
    }
    const initPromise = authenticationTokenInitPromise;
    if (deadline === undefined) {
        return initPromise;
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
        debug("authenticationTokenInit: deadline expired before read");
        return false;
    }
    const initialized = await withTimeout(initPromise, remainingMs);
    if (initialized === undefined) {
        debug("authenticationTokenInit: timed out waiting for token storage read");
        return false;
    }
    return initialized;
};

export const httpSetAuthenticationToken =
    async (data: IOpdsAuthenticationToken, epoch = authenticationTokenGeneration, tokenRevision?: number) => {
        if (!data.opdsAuthenticationUrl) {
            throw new Error("no opdsAutenticationUrl !!");
        }

        await authenticationTokenInit();
        if (epoch === authenticationTokenGeneration && authenticationTokenWipePromise !== undefined) {
            try {
                await authenticationTokenWipePromise;
            } catch (e) {
                debug("httpSetAuthenticationToken: in-flight wipe failed", e);
            }
        }
        if (epoch !== authenticationTokenGeneration) {
            debug("httpSetAuthenticationToken: ignoring stale credentials", data.opdsAuthenticationUrl);
            return undefined;
        }

        const url = new URL(data.opdsAuthenticationUrl);
        const { host } = url;
        const id = CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN_fn(host);
        if (tokenRevision !== undefined && tokenRevision !== getTokenRevision(id)) {
            debug("httpSetAuthenticationToken: ignoring credentials replaced or deleted while refreshing", host);
            return undefined;
        }
        const existing = authenticationToken[id];
        if (!hasStoredAuthenticationToken(data) && existing && hasStoredAuthenticationToken(existing)) {
            debug("httpSetAuthenticationToken: keeping stored credentials while login is pending", host);
            return existing;
        }
        // do not risk showing plaintext access/refresh tokens in console / command line shell
        debug("SET opds authentication credentials for", host); // data

        if (hasStoredAuthenticationToken(data)) {
            const hadPendingDeletion = pendingTokenDeletions.delete(id);
            if (hadPendingDeletion && authenticationTokenDeletionSidecarPersisted) {
                try {
                    await syncAuthenticationTokenDeletionSidecar();
                } catch (e) {
                    debug("httpSetAuthenticationToken: failed to sync pending deletion sidecar", e);
                }
            }
        }
        const res = authenticationToken[id] = data;
        bumpTokenRevision(id);
        authenticationTokenRevision++;

        await persistJson();


        // trigger refresh opds feed local state in FeedList.tsx component
        // see addFeed function in api/opds/feed.ts
        try {
            const store = diMainGet("store");
            store.dispatch(opdsActions.refresh.build());
        } catch {
            // ignore
        }

        return res;
    };

const persistJson = async () => {
    if (!authenticationToken || authenticationTokenUnreadable) {
        debug("persistJson: skipping persistence while token storage is unreadable");
        return;
    }
    try {
        await persistAuthenticationTokenSnapshot();
    } catch (e) {
        debug("persistJson: failed to persist OPDS authentication token storage", e);
    }
};

export const flushPendingAuthenticationTokens = async (deadline?: number): Promise<void> => {
    const initialized = await authenticationTokenInit(deadline);
    if (!initialized) {
        if (hasPendingAuthenticationTokenPersistence()) {
            if (pendingTokenDeletions.size > 0 && !authenticationTokenDeletionSidecarPersisted) {
                try {
                    await writeAuthenticationTokenDeletionSidecar();
                } catch (e) {
                    debug("flushPendingAuthenticationTokens: failed to persist pending deletion sidecar", e);
                }
            }
            throw new Error("OPDS authentication token storage is unreadable; pending tokens were not persisted");
        }
        debug("flushPendingAuthenticationTokens: token storage is unreadable");
        return;
    }
    if (authenticationTokenWipePromise !== undefined) {
        try {
            await authenticationTokenWipePromise;
        } catch (e) {
            debug("flushPendingAuthenticationTokens: in-flight wipe failed", e);
        }
    }
    while (hasPendingAuthenticationTokenPersistence()) {
        const generation = authenticationTokenGeneration;
        if (pendingAuthenticationTokenWipe) {
            const revision = pendingAuthenticationTokenWipeRevision;
            if (authenticationTokenRevision > revision) {
                // Newer credentials were saved after the failed wipe; never remove them.
                if (generation === authenticationTokenGeneration) {
                    pendingAuthenticationTokenWipe = false;
                    pendingAuthenticationTokenWipeRevision = 0;
                }
                continue;
            }
            await removePersistFile(opdsAuthFilePath);
            await deleteAuthenticationTokenDeletionSidecar();
            if (generation === authenticationTokenGeneration) {
                pendingAuthenticationTokenWipe = false;
                pendingAuthenticationTokenWipeRevision = 0;
                if (authenticationTokenRevision > revision) {
                    // Credentials saved while the removal was queued must be persisted again.
                    continue;
                }
                pendingAuthenticationTokenCleanup = false;
                persistedAuthenticationTokenRevision = Math.max(persistedAuthenticationTokenRevision, revision);
            }
        } else if (pendingAuthenticationTokenCleanup
            && authenticationTokenRevision <= persistedAuthenticationTokenRevision) {
            await cleanupPersistFileRemnants(opdsAuthFilePath);
            await deleteAuthenticationTokenDeletionSidecar();
            if (generation === authenticationTokenGeneration) {
                pendingAuthenticationTokenCleanup = false;
            }
        } else {
            await persistAuthenticationTokenSnapshot();
        }
    }
};

export const absorbDBToJson = async () => {
    if (!await authenticationTokenInit()) {
        debug("absorbDBToJson: unable to initialize OPDS authentication token storage");
    }
};

const getAuthenticationTokenContext =
    async (url: URL, method = "GET") => {

        await authenticationTokenInit();
        const epoch = authenticationTokenGeneration;

        const id = CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN_fn(url.host);
        const auth = authenticationToken[id];
        if (!auth) {
            return undefined;
        }
        if (auth.accessToken?.includes("nonce=") && auth.accessToken?.includes("uri=")) {

            const data = parseDigestString(auth.accessToken);
            auth.accessToken = digestAuthentication({
                ...data,
                uri: url.pathname + url.search,
                password: auth.password,
                method: method.toUpperCase(),
            });
        }
        return { auth, epoch, tokenRevision: getTokenRevision(id) };
    };

export const getAuthenticationToken =
    async (url: URL, method = "GET") => {
        const context = await getAuthenticationTokenContext(url, method);
        return context?.auth;
    };

export const deleteAuthenticationToken = async (host: string, epoch = authenticationTokenGeneration, tokenRevision?: number) => {
    const generation = epoch;
    const initialized = await authenticationTokenInit();
    if (generation !== authenticationTokenGeneration || authenticationTokenWipePromise !== undefined) {
        // Storage was wiped while initializing, so the token is already removed.
        return;
    }

    const id = CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN_fn(host);
    if (tokenRevision !== undefined && tokenRevision !== getTokenRevision(id)) {
        debug("deleteAuthenticationToken: ignoring token replaced or deleted while request was in flight", host);
        return;
    }
    delete authenticationToken[id];
    bumpTokenRevision(id);
    authenticationTokenRevision++;
    pendingTokenDeletions.add(id);

    if (!initialized) {
        try {
            await writeAuthenticationTokenDeletionSidecar();
        } catch (sidecarError) {
            debug("deleteAuthenticationToken: failed to persist pending deletion sidecar", sidecarError);
        }
        throw new Error(`OPDS authentication token storage is unreadable; cannot persist token removal for ${host}`);
    }

    await persistAuthenticationTokenSnapshot(true);
};

export const wipeAuthenticationTokenStorage = async () => {
    authenticationTokenGeneration++;
    const generation = authenticationTokenGeneration;
    authenticationToken = {};
    pendingTokenDeletions.clear();
    tokenRevisions.clear();
    authenticationTokenRevision++;
    const revision = authenticationTokenRevision;
    pendingAuthenticationTokenWipe = true;
    pendingAuthenticationTokenWipeRevision = revision;
    authenticationTokenInitialized = true;
    authenticationTokenUnreadable = false;
    const wipe = (async () => {
        let wipeError: unknown;
        try {
            await removePersistFile(opdsAuthFilePath);
        } catch (e) {
            wipeError = e;
        }
        try {
            await deleteAuthenticationTokenDeletionSidecar();
        } catch (e) {
            wipeError ??= e;
        }
        if (wipeError) {
            throw wipeError;
        }
        if (generation === authenticationTokenGeneration) {
            pendingAuthenticationTokenWipe = false;
            pendingAuthenticationTokenWipeRevision = 0;
            pendingAuthenticationTokenCleanup = false;
            persistedAuthenticationTokenRevision = Math.max(persistedAuthenticationTokenRevision, revision);
        }
    })();
    authenticationTokenWipePromise = wipe;
    try {
        return await wipe;
    } catch (e) {
        if (generation === authenticationTokenGeneration) {
            pendingAuthenticationTokenCleanup = true;
        }
        throw e;
    } finally {
        if (authenticationTokenWipePromise === wipe) {
            authenticationTokenWipePromise = undefined;
        }
    }
};

const isAuthenticationTokenContextCurrent = (epoch: number, tokenRevision: number | undefined, host: string): boolean => {
    if (epoch !== authenticationTokenGeneration) {
        return false;
    }
    if (tokenRevision !== undefined && tokenRevision !== getTokenRevision(CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN_fn(host))) {
        return false;
    }
    return true;
};

const refreshAuthenticationToken = (
    auth: IOpdsAuthenticationToken,
    epoch: number,
    tokenRevision: number | undefined,
    host: string,
    manualRedirect: boolean,
): Promise<IOpdsAuthenticationToken | undefined> => {
    const { refreshToken, refreshUrl } = auth;
    if (!refreshToken || !refreshUrl) {
        return Promise.resolve(undefined);
    }
    let refreshUrlObject: URL;
    try {
        refreshUrlObject = new URL(refreshUrl);
    } catch {
        return Promise.resolve(undefined);
    }
    const key = `${epoch}:${tokenRevision ?? ""}:${host}`;
    const previous = pendingAuthenticationTokenRefreshes.get(key);
    const refreshPromise = (async () => {
        if (previous !== undefined) {
            const previousResult = await previous;
            if (previousResult !== undefined) {
                return previousResult;
            }
        }
        if (!isAuthenticationTokenContextCurrent(epoch, tokenRevision, host)) {
            debug("refreshAuthenticationToken: authentication token wiped or replaced before refresh", host);
            return undefined;
        }
        const options: RequestInit = {};
        const headers = new Headers();
        options.headers = headers;
        if (manualRedirect) {
            options.redirect = "manual";
        }
        if (auth.pkce) {
            headers.set("Content-Type", "application/x-www-form-urlencoded");
            options.body = createOpdsPkceRefreshTokenRequest(refreshToken);
        } else {
            headers.set("Content-Type", "application/json");
            options.body = JSON.stringify({
                refresh_token: refreshToken,
                grant_type: "refresh_token",
            });
        }
        const httpPostResponse = await httpPost(refreshUrlObject, options);
        if (!httpPostResponse.isSuccess || !httpPostResponse.response) {
            return undefined;
        }
        const jsonDataResponse: any = await httpPostResponse.response.json?.();
        const newRefreshToken = typeof jsonDataResponse?.refresh_token === "string"
            ? jsonDataResponse.refresh_token
            : undefined;
        const newAccessToken = typeof jsonDataResponse?.access_token === "string"
            ? jsonDataResponse.access_token
            : undefined;
        // Commit the rotated credentials before releasing the shared promise so a
        // concurrent or retried 401 cannot preserve a consumed refresh token.
        const savedAuth = await httpSetAuthenticationToken({
            ...auth,
            refreshToken: newRefreshToken || auth.refreshToken,
            accessToken: newAccessToken || auth.accessToken,
        }, epoch, tokenRevision);
        return savedAuth;
    })().finally(() => {
        if (pendingAuthenticationTokenRefreshes.get(key) === refreshPromise) {
            pendingAuthenticationTokenRefreshes.delete(key);
        }
    });
    pendingAuthenticationTokenRefreshes.set(key, refreshPromise);
    return refreshPromise;
};

const _proxyAgentCache = new LRUCache<string, ProxyAgent>({
    max: 20,
    dispose: (agent) => agent.destroy(),
});

// Background GETs can opt out of both the shared cookie jar and OPDS authentication.
type THttpFetchOptions = THttpOptions & { omitSession?: boolean; parseProblemDetails?: boolean };

async function httpFetchRawResponse(
    url: string | URL,
    options: THttpFetchOptions = {},
    // redirectCounter = 0,
    locale = tryCatchSync(() => diMainGet("store").getState().i18n.locale, filename_) || "en", // en fallback if the request is done before the start of the redux store
): Promise<THttpResponse> {

    url = new URL(url);
    if (url.host.startsWith("apiapploans.org.edrlab.thoriumreader")) {
        const [, idGln, host] = url.host.split(".break.");

        debug("http fetch dilicom api app server ", idGln, url.toString());
        url.host = host;
    }

    options.headers = options.headers instanceof Headers
        ? options.headers
        : new Headers(options.headers || {});
    (options.headers as Headers).set("user-agent", "thorium-desktop");
    (options.headers as Headers).set("accept-language", `${locale},en-US;q=0.7,en;q=0.5`);

    // Redirect now handled internally, see https://github.com/valeriangalliat/fetch-cookie/blob/master/CHANGELOG.md#200---2022-02-17
    //
    // options.redirect = "manual"; // handle cookies

    // https://github.com/node-fetch/node-fetch#custom-agent
    // httpAgent doesn't works // err: Protocol "http:" not supported. Expected "https:
    // https://github.com/edrlab/thorium-reader/issues/1323#issuecomment-911772951
    const requestTimeout = options.timeout || DEFAULT_HTTP_TIMEOUT;
    const autoSelectFamilyAttemptTimeout = Math.min(
        requestTimeout,
        DEFAULT_AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT,
    );

    const cacheKey = `${requestTimeout}`;
    debug("ProxyAgent cache key: %o", cacheKey);

    let proxyAgent = _proxyAgentCache.get(cacheKey);
    if (!proxyAgent) {
        debug("Cache miss for ProxyAgent: %o", cacheKey);

        const httpAgentOptions: http.AgentOptions = {
            timeout: requestTimeout,
            autoSelectFamilyAttemptTimeout,
        };

        const httpsAgentOptions: https.AgentOptions = {
            ...httpAgentOptions,
            rejectUnauthorized: !__TH__IS_DEV__,
        };

        const httpsAgent = new https.Agent(httpsAgentOptions);
        const httpAgent = new http.Agent(httpAgentOptions);

        proxyAgent = new ProxyAgent({
            ...httpsAgentOptions,
            httpAgent: httpAgent,
            httpsAgent: httpsAgent,
            // getProxyForUrl: (url) => {
            //     debug("need to proxify this URL: ", url);
            //     return "http://127.0.0.1:8888"
            // }
        });

        proxyAgent.options.ca = TLS_CERTIFICATES;

        _proxyAgentCache.set(cacheKey, proxyAgent);
    } else {
        debug("Cache hit for ProxyAgent: %o", cacheKey);
    }

    // seems already implemented in the ProxyAgent package:
    // https://github.com/TooTallNate/proxy-agents/blob/70023c12abe0d014004af6309ff7d0fdbaa60875/packages/proxy-agent/src/index.ts#L122
    // so not used anymore
    // options.agent = (parsedURL: URL) => {
    //     if (parsedURL.protocol === "http:") {
    //         return httpAgent;
    //     } else {
    //         return httpsAgent;
    //     }
    // };

    options.agent = proxyAgent;

    // if (!options.agent && /^https:\/\//.test(url.toString())) {
    //     const httpsAgent = new https.Agent({
    //         timeout: options.timeout || DEFAULT_HTTP_TIMEOUT,
    //         rejectUnauthorized: __TH__IS_DEV__ ? false : true,
    //     });
    //     options.agent = httpsAgent;
    // }
    options.timeout = requestTimeout;

    options.maxRedirect = MAX_FOLLOW_REDIRECT;

    let timeSignal: AbortSignal | undefined;
    let timeout: NodeJS.Timeout | undefined;
    if (!options.signal) {
        timeSignal = timeoutSignal(options.timeout);
        options.signal = timeSignal;
        (options.signal as any).__abortReasonTimeout = true;
    } else if (options.abortController) {
        timeout = setTimeout(() => {
            timeout = undefined;
            if (options.abortController?.signal) {
                (options.abortController.signal as any).__abortReasonTimeout = true;
            }
            // normally implied: options.signal === options.abortController.signal (see downloader.ts)
            // ... but just in case another signal is configured:
            if (options.signal) {
                (options.signal as any).__abortReasonTimeout = true;
            }
            if (options.abortController && !options.abortController.signal?.aborted) {
                try {
                    options.abortController.abort();
                } catch {}
            }
        }, options.timeout);
    } else {
        // TODO: handle signal without our own downloader.ts AbortController?
        // (probably not needed as we control the full fetch lifecycle, there are no such occurences in our codebase)
        // const controller = new AbortController();
        // timeout = setTimeout(() => {
        //     timeout = undefined;
        //     if (controller?.signal) {
        //         (controller.signal as any).__abortReasonTimeout = true;
        //     }
        //     // propagate the timeout state to any other existing signal,
        //     // so we can test in the fetch catch() / promise rejection
        //     if (options.signal) {
        //         (options.signal as any).__abortReasonTimeout = true;
        //     }
        //     if (controller) {
        //         try {
        //             controller.abort(); // not bound to fetch, so does nothing!
        //         } catch {}
        //     }
        // }, options.timeout);
    }

    let response: Response;
    try {
        response = options.omitSession
            ? await nodeFetch(url.toString(), options)
            : await fetchWithCookie(url.toString(), options);
    } finally {
        // FIXED in https://github.com/node-fetch/timeout-signal/releases/tag/v2.0.0
        // // module-level weakmap of timeouts,
        // // see https://github.com/node-fetch/timeout-signal/blob/main/index.js
        // if (timeSignal) {
        //     try {
        //         timeoutSignal.clear(timeSignal);
        //     } catch {}
        // }

        // our local, closure-level timeout
        if (timeout) {
            clearTimeout(timeout);
            timeout = undefined;
        }
    }

    debug("fetch URL:", `${url}`);
    debug("Response URL:", response.url);
    debug("Method", options.method);
    debug("Request headers :");
    debug(options.headers);
    debug("###");
    debug("OK: ", response.ok);
    debug("status code :", response.status);
    debug("status text :", response.statusText);

    // Redirect now handled internally, see https://github.com/valeriangalliat/fetch-cookie/blob/master/CHANGELOG.md#200---2022-02-17
    //
    // // manual Redirect to handle cookies
    // // https://github.com/node-fetch/node-fetch/blob/0d35ddbf7377a483332892d2b625ec8231fa6181/src/index.js#L129
    // if (isRedirect(response.status)) {

    //     const location = response.headers.get("Location");
    //     debug("Redirect", response.status, "to: ", location);

    //     if (location) {
    //         const locationUrl = resolve(response.url, location);

    //         if (redirectCounter > FOLLOW_REDIRECT_COUNTER) {
    //             throw new Error(`maximum redirect reached at: ${url}`);
    //         }

    //         if (
    //             response.status === 303 ||
    //             ((response.status === 301 || response.status === 302) && options.method === "POST")
    //         ) {
    //             options.method = "GET";
    //             options.body = undefined;
    //             if (options.headers) {
    //                 if (!(options.headers instanceof Headers)) {
    //                     options.headers = new Headers(options.headers);
    //                 }
    //                 (options.headers as Headers).delete("content-length");
    //             }
    //         }

    //         return await httpFetchRawResponse(locationUrl, options, redirectCounter + 1, locale);
    //     } else {
    //         debug("No location URL to redirect");
    //     }
    // }

    // ALTERNATIVELY, Promise.race()
    //
    // See: https://github.com/simonplend/how-to-cancel-an-http-request-in-node-js/blob/main/example-node-fetch.mjs
    //
    // import { setTimeout } from "node:timers/promises";
    // const cancelRequest = new AbortController();
    // const cancelTimeout = new AbortController();
    // const fetchWithCookieResponsePromise = async () => {
    //     try {
    //         // response
    //     } finally {
    //         cancelTimeout.abort();
    //     }
    // }
    // const timeoutPromise = async () => {
    //     try {
    //         await setTimeout(options.timeout, undefined, { signal: cancelTimeout.signal });
    //         cancelRequest.abort();
    //     } catch (_err) {
    //         return;
    //     }
    //     throw new Error(`HTTP fetch request timeout ${options.timeout}ms`);
    // };
    // return Promise.race([fetchWithCookieResponsePromise, timeoutPromise()]);
    return response;
}

const handleCallback =
    async <T = undefined>(res: IHttpGetResult<T>, callback: THttpGetCallback<T>) => {
        if (callback) {
            res = await Promise.resolve(callback(res));

            // remove for IPC sync
            res.body = undefined;
            res.response = undefined;
        }
        return res;
    };

async function httpFetchFormattedResponse<TData = undefined>(
    url: string | URL,
    options?: THttpFetchOptions,
    callback?: THttpGetCallback<TData>,
    locale?: keyof typeof availableLanguages,
): Promise<IHttpGetResult<TData>> {

    let result: IHttpGetResult<TData> = {
        isFailure: true,
        isSuccess: false,
        url,
    };

    try {
        const response = await httpFetchRawResponse(url, options, locale);

        const responseURL = new URL(response.url);
        const urlURL = new URL(url);

        // handle authentication if url and response url missmatch and if an authentication token is present
        if (
            options.method === "get" &&
            !options.omitSession &&
            responseURL.href !== urlURL.href &&
            !(urlURL.protocol === "https:" && responseURL.protocol === "http:") &&
            response.status === 401 &&
            (await getAuthenticationToken(responseURL))?.accessToken
        ) {
            return httpGetWithAuth(true)(response.url, options, callback, locale);
        }

        debug("Response headers :");
        debug({ ...response.headers.raw() });
        debug("###");

        let statusMessage = response.statusText;
        // A cloned stream can block on its unread sibling when a download caller only needs the headers.
        if (options.parseProblemDetails !== false && (!response.ok || debug.enabled) &&
            contentTypeisApiProblem(parseContentType(response.headers.get("Content-Type")))) {
            try {
                const problem = await response.clone().json();
                debug("Problem Details response JSON:", problem);
                const title = problem && typeof problem === "object" && "title" in problem ? problem.title : undefined;
                const detail = problem && typeof problem === "object" && "detail" in problem ? problem.detail : undefined;
                const messages = [title, detail]
                    .filter((value): value is string => typeof value === "string" && !!value.trim())
                    .map((value) => value.trim());
                if (!response.ok && messages.length) {
                    statusMessage = [...new Set(messages)].join(": ");
                }
            } catch (error) {
                debug("Unable to parse Problem Details response JSON:", error);
            }
        }

        result = {
            isAbort: false,
            isNetworkError: false,
            isTimeout: false,
            isFailure: !response.ok/*response.status < 200 || response.status >= 300*/,
            isSuccess: response.ok/*response.status >= 200 && response.status < 300*/,
            url,
            responseUrl: response.url,
            statusCode: response.status,
            statusMessage,
            body: response.body,
            response,
            data: undefined,
            contentType: response.headers.get("Content-Type"),
            // cookies: response.headers.get("Set-Cookie"),
        };
    } catch (err: any) {

        const errStr = err.toString();

        debug("### HTTP FETCH ERROR ###");
        // debug(errStr);
        debug(err);
        debug("url: ", url);
        debug("options: ", {
            ...options,
            agent: options.agent?.constructor.name,
        });

        if (errStr.includes("timeout") || (options?.signal as any)?.__abortReasonTimeout) { // err.name === "FetchError"
            result = {
                isAbort: false,
                isNetworkError: true,
                isTimeout: true,
                isFailure: true,
                isSuccess: false,
                url,
                statusMessage: errStr,
            };
        } else if (err.name === "AbortError" || err instanceof AbortError) {
            result = {
                isAbort: true,
                isNetworkError: false,
                isTimeout: false,
                isFailure: true,
                isSuccess: false,
                url,
            };
        } else { // err.name === "FetchError"
            result = {
                isAbort: false,
                isNetworkError: true,
                isTimeout: false,
                isFailure: true,
                isSuccess: false,
                url,
                statusMessage: errStr,
            };
        }

        Object.defineProperty(result, "cause", { value: err, enumerable: false });

        debug("HTTP FAIL RESUlT");
        debug(result);
        debug("#################");

    }

    result = await handleCallback(result, callback);
    return result;
}

export const httpGetWithAuth =
    (enableAuth = true): typeof httpFetchFormattedResponse =>
        async (...arg) => {

            const [_url, _options, _callback, ..._arg] = arg;

            const options = _options || {};
            options.method = "get";

            // const response = await httpFetchFormattedResponse(
            //     _url,
            //     options,
            //     enableAuth ? undefined : _callback,
            //     ..._arg,
            // );

            if (enableAuth && !options.omitSession) {
                // response.statusCode === 401

                // enableAuth always activate on httpGet request
                // means that on each request the acessToken is returned and not only for the 401 http response
                // specific to 'librarySimplified' server implementation

                const url = _url instanceof URL ? _url : new URL(_url);

                const context = await getAuthenticationTokenContext(url, options.method.toUpperCase());

                if (context?.auth.accessToken) {
                    // We have an authentication token for this host.
                    // We should use it by default
                    // Because we won't always get a 401 response that will ask us to use it.
                    return httpGetUnauthorized(context.auth, context.epoch, true, context.tokenRevision)(_url, options, _callback, ..._arg);
                }

                // return await handleCallback(response, _callback);
            }

            // return response;
            return httpFetchFormattedResponse(
                _url,
                options,
                _callback,
                ..._arg,
            );

        };

export const httpGet = httpGetWithAuth(true);

const httpGetUnauthorized =
    (auth: IOpdsAuthenticationToken, epoch: number, enableRefresh = true, tokenRevision?: number): typeof httpFetchFormattedResponse =>
        async (...arg) => {

            const [_url, _options, _callback, ..._arg] = arg;

            const url = _url instanceof URL ? _url : new URL(_url);
            const options = _options || {};

            const { accessToken, tokenType } = auth;

            options.headers = options.headers instanceof Headers
                ? options.headers
                : new Headers(options.headers || {});

            (options.headers as Headers).set("Authorization", httpSetHeaderAuthorization(tokenType || "Bearer", accessToken));

            const response = await httpGetWithAuth(false)(
                url,
                options,
                enableRefresh ? undefined : _callback,
                ..._arg,
            );

            // HTTP status code Bad Request?
            // this works, but may be a flase flag with some auth servers, so better do nothing
            // if (response.statusCode === 400) {
            //     // Most likely because of a incorrect Authorization header => server rejects (e.g. Basic vs. Digest switch in Calibre OPDS server)
            //     await deleteAuthenticationToken(url.host);
            //     (options.headers as Headers).delete("Authorization");
            //     const responseWithoutAuth = await httpGetWithAuth(
            //         false,
            //     )(url, options, _callback, ..._arg);
            //     return responseWithoutAuth || response;
            // }

            if (enableRefresh) {
                if (response.statusCode === 401) {
                    const responseUrl = response.responseUrl
                        ? new URL(response.responseUrl)
                        : url;
                    if (responseUrl.origin !== url.origin) {
                        // Redirect authentication is handled against the final
                        // host. Do not invalidate the original host's valid
                        // credentials when the final host remains unauthorized.
                        return handleCallback(response, _callback);
                    }
                    if (auth.refreshUrl && auth.refreshToken) {
                        const responseAfterRefresh = await httpGetUnauthorizedRefresh(
                            auth,
                            epoch,
                            tokenRevision,
                        )(url, options, _callback, ..._arg);
                        if (responseAfterRefresh) {
                            return responseAfterRefresh;
                        }
                    }
                    if (!isAuthenticationTokenContextCurrent(epoch, tokenRevision, url.host)) {
                        if (epoch === authenticationTokenGeneration) {
                            const currentAuth = await getAuthenticationToken(url, options.method.toUpperCase());
                            if (currentAuth?.accessToken && currentAuth !== auth) {
                                debug("httpGetUnauthorized: retrying with current authentication token", url.host);
                                return httpGetUnauthorized(currentAuth, epoch, false)(url, options, _callback, ..._arg);
                            }
                        }
                        debug("httpGetUnauthorized: authentication token wiped or replaced while handling 401", url.host);
                        return handleCallback(response, _callback);
                    }
                    // Most likely because of a wrong access token, rovoked/invalid token
                    // In some cases the returned content won't launch a new authentication process
                    // It's safer to just delete the access token and start afresh now.
                    await tryCatch(
                        () => deleteAuthenticationToken(url.host, epoch, tokenRevision),
                        filename_,
                        "failed to delete OPDS authentication token after 401",
                    );
                    (options.headers as Headers).delete("Authorization");
                    return await httpGetWithAuth(
                        false,
                    )(url, options, _callback, ..._arg);
                }
                return await handleCallback(response, _callback);
            }
            return response;
        };

const httpGetUnauthorizedRefresh =
    (auth: IOpdsAuthenticationToken, epoch: number, tokenRevision?: number): typeof httpFetchFormattedResponse | undefined =>
        async (...arg) => {
            const url = arg[0] instanceof URL ? arg[0] : new URL(arg[0]);
            const refreshedAuth = await refreshAuthenticationToken(auth, epoch, tokenRevision, url.host, false);
            if (!refreshedAuth) {
                return undefined;
            }
            if (epoch !== authenticationTokenGeneration) {
                debug("httpGetUnauthorizedRefresh: authentication token wiped while refreshing", url.host);
                return undefined;
            }

            return httpGetUnauthorized(refreshedAuth, epoch, false)(...arg);
        };

export const httpPost: typeof httpFetchFormattedResponse =
    async (...arg) => {

        let [, options] = arg;

        options = options || {};
        options.method = "post";
        arg[1] = options;

        // do not risk showing plaintext password in console / command line shell
        // debug("Body:");
        // debug(options.body);

        return httpFetchFormattedResponse(...arg);
    };

const httpWriteWithAuthInternal =
    (enableAuth: boolean): typeof httpFetchFormattedResponse =>
        async (...arg) => {
            const [_url, _options, _callback, ..._arg] = arg;
            const url = _url instanceof URL ? _url : new URL(_url);
            const options = _options || {};
            options.method = options.method === "delete" ? "delete" : "put";

            if (enableAuth) {
                const context = await getAuthenticationTokenContext(url, options.method.toUpperCase());
                if (context?.auth.accessToken) {
                    return httpWriteUnauthorized(context.auth, context.epoch, true, context.tokenRevision)(url, options, _callback, ..._arg);
                }
            }

            // Like GET, fetch-cookie follows redirects and returns the final response.
            const response = await httpFetchFormattedResponse(url, options, undefined, _arg[0]);
            const responseUrl = response.responseUrl ? new URL(response.responseUrl) : url;
            if (response.statusCode === 401 && responseUrl.href !== url.href &&
                !(url.protocol === "https:" && responseUrl.protocol === "http:") &&
                (await getAuthenticationToken(responseUrl, options.method.toUpperCase()))?.accessToken) {
                options.headers = new Headers(options.headers || {});
                if (responseUrl.origin !== url.origin) {
                    for (const header of ["Authorization", "Cookie", "Cookie2", "Host", "Proxy-Authorization"]) {
                        (options.headers as Headers).delete(header);
                    }
                }
                return httpWriteWithAuthInternal(true)(responseUrl, options, _callback, ..._arg);
            }
            return handleCallback(response, _callback);
        };

const httpWriteUnauthorized =
    (
        auth: IOpdsAuthenticationToken,
        epoch: number,
        enableRefresh: boolean,
        tokenRevision?: number,
    ): typeof httpFetchFormattedResponse =>
        async (...arg) => {

            const [_url, _options, _callback, ..._arg] = arg;

            const url = _url instanceof URL ? _url : new URL(_url);
            const options = _options || {};
            const { accessToken, tokenType } = auth;

            options.headers = options.headers instanceof Headers
                ? options.headers
                : new Headers(options.headers || {});
            (options.headers as Headers).set(
                "Authorization",
                httpSetHeaderAuthorization(tokenType || "Bearer", accessToken),
            );

            const response = await httpWriteWithAuthInternal(false)(
                url,
                options,
                enableRefresh ? undefined : _callback,
                ..._arg,
            );

            if (enableRefresh) {
                if (response.statusCode === 401) {
                    const responseUrl = response.responseUrl
                        ? new URL(response.responseUrl)
                        : url;
                    if (responseUrl.origin !== url.origin) {
                        // The final-host branch has already handled its own
                        // credentials. Keep the original host token intact.
                        return handleCallback(response, _callback);
                    }
                    if (auth.refreshUrl && auth.refreshToken) {
                        const responseAfterRefresh = await httpWriteUnauthorizedRefresh(
                            auth,
                            epoch,
                            tokenRevision,
                        )(response.url, options, _callback, ..._arg);
                        if (responseAfterRefresh) {
                            return responseAfterRefresh;
                        }
                    }
                    if (!isAuthenticationTokenContextCurrent(epoch, tokenRevision, url.host)) {
                        if (epoch === authenticationTokenGeneration) {
                            const currentAuth = await getAuthenticationToken(url, options.method.toUpperCase());
                            if (currentAuth?.accessToken && currentAuth !== auth) {
                                debug("httpWriteUnauthorized: retrying with current authentication token", url.host);
                                return httpWriteUnauthorized(currentAuth, epoch, false)(response.url, options, _callback, ..._arg);
                            }
                        }
                        debug("httpWriteUnauthorized: authentication token wiped or replaced while handling 401", url.host);
                        return handleCallback(response, _callback);
                    }

                    await tryCatch(
                        () => deleteAuthenticationToken(url.host, epoch, tokenRevision),
                        filename_,
                        "failed to delete OPDS authentication token after 401",
                    );
                    (options.headers as Headers).delete("Authorization");
                    return httpWriteWithAuthInternal(false)(
                        response.url,
                        options,
                        _callback,
                        ..._arg,
                    );
                }
                return handleCallback(response, _callback);
            }
            return response;
        };

const httpWriteUnauthorizedRefresh =
    (
        auth: IOpdsAuthenticationToken,
        epoch: number,
        tokenRevision?: number,
    ): typeof httpFetchFormattedResponse | undefined =>
        async (...arg) => {
            const url = arg[0] instanceof URL ? arg[0] : new URL(arg[0]);
            const refreshedAuth = await refreshAuthenticationToken(auth, epoch, tokenRevision, url.host, true);
            if (!refreshedAuth) {
                return undefined;
            }
            if (epoch !== authenticationTokenGeneration) {
                debug("httpWriteUnauthorizedRefresh: authentication token wiped while refreshing", url.host);
                return undefined;
            }

            return httpWriteUnauthorized(
                refreshedAuth,
                epoch,
                false,
            )(...arg);
        };

/**
 * Authenticated HTTP PUT for OPDS resources.
 *
 * Keep this separate from httpPut: the latter is also used by LCP/LSD endpoints,
 * where OPDS authentication-token lookup and refresh must not be applied.
 */
export const httpPutWithAuth: typeof httpFetchFormattedResponse = (url, options, ...args) =>
    httpWriteWithAuthInternal(true)(url, { ...options, method: "put" }, ...args);

export const httpDeleteWithAuth: typeof httpFetchFormattedResponse = (url, options, ...args) =>
    httpWriteWithAuthInternal(true)(url, { ...options, method: "delete" }, ...args);

export const httpPut: typeof httpFetchFormattedResponse =
    async (...arg) => {

        const [url, initialOptions, callback, locale] = arg;

        const options = initialOptions || {};
        options.method = "put";

        // do not risk showing plaintext password in console / command line shell
        // debug("Body:");
        // debug(options.body);

        return httpFetchFormattedResponse(url, options, callback, locale);
    };
