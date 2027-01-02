// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable } from "node:stream";
import { transferProfile } from "readium-desktop/main/customization/transfer";
import { _APP_VERSION } from "readium-desktop/preprocessor-directives";

jest.mock("electron", () => ({
    safeStorage: {
        isAsyncEncryptionAvailable: async () => true,
        encryptStringAsync: async (plainText: string) => Buffer.from(plainText, "utf8"),
        decryptStringAsync: async (encrypted: Buffer) => ({ result: encrypted.toString("utf8"), shouldReEncrypt: false }),
    },
}));

jest.mock("timeout-signal", () => ({
    __esModule: true,
    default: () => new AbortController().signal,
}));

jest.mock("node-fetch", () => {
    class Headers {
        private readonly values = new Map<string, string>();

        constructor(initial?: Headers | Record<string, string>) {
            if (initial instanceof Headers) {
                for (const [key, value] of initial.values) {
                    this.values.set(key, value);
                }
            } else if (initial) {
                for (const [key, value] of Object.entries(initial)) {
                    this.set(key, value);
                }
            }
        }

        public delete(key: string) {
            this.values.delete(key.toLowerCase());
        }

        public get(key: string) {
            return this.values.get(key.toLowerCase()) || null;
        }

        public raw() {
            return Object.fromEntries([...this.values].map(([key, value]) => [key, [value]]));
        }

        public set(key: string, value: string) {
            this.values.set(key.toLowerCase(), value);
        }
    }

    class AbortError extends Error {}

    return { __esModule: true, default: jest.fn(), AbortError, Headers };
});

function mockDiFactory() {
    return {
        diMainGet: () => {
            throw new Error("No store in this isolated test");
        },
        opdsAuthFilePath: "thorium-http-get-auth-test.json",
    };
}

jest.mock("readium-desktop/main/di", mockDiFactory);
jest.mock("../../../src/main/di", mockDiFactory);

jest.mock("readium-desktop/main/network/fetch", () => ({
    fetchWithCookie: jest.fn(),
}));

jest.mock("../../../src/main/network/proxy-agent", () => ({
    ProxyAgent: class ProxyAgent {
        public readonly options: Record<string, unknown>;

        constructor(options: Record<string, unknown>) {
            this.options = options;
        }
    },
}));

import {
    getAuthenticationToken,
    httpGet,
    httpSetAuthenticationToken,
    wipeAuthenticationTokenStorage,
} from "readium-desktop/main/network/http";
import { fetchWithCookie } from "readium-desktop/main/network/fetch";

const fetchWithCookieMock = jest.mocked(fetchWithCookie);
const nodeFetchMock = jest.mocked(jest.requireMock<{ default: typeof fetchWithCookie }>("node-fetch").default);
const url = "https://example.org/publications/1/progression";

const response = (
    status: number,
    value: unknown = {},
    responseUrl = url,
    extraHeaders: Record<string, string> = {},
) => {
    const body = JSON.stringify(value);
    const headers = new Map<string, string>([
        ["content-type", "application/json"],
        ...Object.entries(extraHeaders).map(([key, headerValue]) => [key.toLowerCase(), headerValue] as const),
    ]);
    return {
        body: undefined,
        headers: {
            get: (key: string) => headers.get(key.toLowerCase()) || null,
            raw: () => Object.fromEntries([...headers].map(([key, headerValue]) => [key, [headerValue]])),
        },
        json: async () => value,
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 401 ? "Unauthorized" : "OK",
        text: async () => body,
        url: responseUrl,
    } as unknown as Awaited<ReturnType<typeof fetchWithCookie>>;
};

describe("authenticated HTTP GET redirects", () => {
    let readFileSpy: jest.SpiedFunction<typeof fs.promises.readFile>;
    let writeFileSpy: jest.SpiedFunction<typeof fs.promises.writeFile>;
    let renameSpy: jest.SpiedFunction<typeof fs.promises.rename>;

    beforeAll(() => {
        (globalThis as any).__TH__IS_DEV__ = false;
        readFileSpy = jest.spyOn(fs.promises, "readFile").mockRejectedValue(
            Object.assign(new Error("not found"), { code: "ENOENT" }),
        );
        writeFileSpy = jest.spyOn(fs.promises, "writeFile").mockResolvedValue();
        const originalRename = fs.promises.rename.bind(fs.promises);
        renameSpy = jest.spyOn(fs.promises, "rename").mockImplementation(async (oldPath, newPath) => {
            if (typeof newPath === "string" && newPath.endsWith(".safe.json")) {
                return;
            }
            return originalRename(oldPath, newPath);
        });
    });

    beforeEach(async () => {
        fetchWithCookieMock.mockReset();
        nodeFetchMock.mockReset();
        await wipeAuthenticationTokenStorage();
        await httpSetAuthenticationToken({
            accessToken: "old-access-token",
            opdsAuthenticationUrl: "https://example.org/authentication",
            tokenType: "Bearer",
        });
    });

    afterAll(() => {
        readFileSpy.mockRestore();
        writeFileSpy.mockRestore();
        renameSpy.mockRestore();
    });

    it.each([url, "https://other.example.org/profile.thorium"])(
        "keeps background GETs isolated from catalog credentials and cookies on a 401 at %s",
        async (destination) => {
            await httpSetAuthenticationToken({
                accessToken: "destination-token",
                opdsAuthenticationUrl: "https://other.example.org/authentication",
                tokenType: "Bearer",
            });
            writeFileSpy.mockClear();
            const { signal } = new AbortController();
            nodeFetchMock.mockResolvedValueOnce(response(401, {}, destination, { "Set-Cookie": "session=updated" }));

            const result = await httpGet(url, { omitSession: true, signal, headers: { "If-None-Match": '"v1"' } });

            expect(result.statusCode).toBe(401);
            expect(fetchWithCookieMock).not.toHaveBeenCalled();
            expect(nodeFetchMock).toHaveBeenCalledTimes(1);
            const [source, options] = nodeFetchMock.mock.calls[0];
            expect(source).toBe(url);
            expect(options.signal).toBe(signal);
            const headers = options.headers as { get(name: string): string | null };
            expect(headers.get("If-None-Match")).toBe('"v1"');
            expect(headers.get("Authorization")).toBeNull();
            expect(headers.get("Cookie")).toBeNull();
            expect(writeFileSpy).not.toHaveBeenCalled();
            await expect(getAuthenticationToken(new URL(url))).resolves.toMatchObject({ accessToken: "old-access-token" });
            await expect(getAuthenticationToken(new URL("https://other.example.org/"))).resolves.toMatchObject({
                accessToken: "destination-token",
            });
        },
    );

    it("keeps an initial profile import isolated from both hosts' catalog sessions across redirects", async () => {
        const source = "https://example.org/profile.thorium";
        const mirror = "https://other.example.org/profile.thorium";
        await httpSetAuthenticationToken({
            accessToken: "mirror-token", opdsAuthenticationUrl: "https://other.example.org/authentication", tokenType: "Bearer",
        });
        nodeFetchMock
            .mockResolvedValueOnce(response(302, {}, source, { Location: mirror, "Set-Cookie": "session=new" }))
            .mockResolvedValueOnce(Object.assign(response(200, {}, mirror), { body: Readable.from(["profile"]) }));
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-profile-import-"));
        try {
            const destination = path.join(directory, "import.part");
            const { signal } = new AbortController();
            await transferProfile(source, destination, { signal, onProgress: jest.fn() });
            expect(fs.readFileSync(destination, "utf8")).toBe("profile");
            expect(fetchWithCookieMock).not.toHaveBeenCalled();
            expect(nodeFetchMock.mock.calls.map(([target]) => target)).toEqual([
                `${source}?thoriumdesktop=${encodeURIComponent(_APP_VERSION)}`,
                mirror,
            ]);
            for (const [, options] of nodeFetchMock.mock.calls) {
                expect(options.redirect).toBe("manual");
                const headers = options.headers as { get(name: string): string | null };
                expect(headers.get("Authorization")).toBeNull();
                expect(headers.get("Cookie")).toBeNull();
            }
        } finally {
            fs.rmSync(directory, { recursive: true, force: true });
        }
    });

    it("preserves original credentials when the redirected host remains unauthorized", async () => {
        const destination = "https://other.example.org/book";
        await httpSetAuthenticationToken({
            accessToken: "destination-token",
            opdsAuthenticationUrl: "https://other.example.org/authentication",
            tokenType: "Bearer",
        });
        fetchWithCookieMock
            .mockResolvedValueOnce(response(401, {}, destination))
            .mockResolvedValueOnce(response(401, {}, destination))
            .mockResolvedValueOnce(response(401, {}, destination));

        const result = await httpGet(url);

        expect(result.statusCode).toBe(401);
        expect(fetchWithCookieMock).toHaveBeenCalledTimes(3);
        await expect(getAuthenticationToken(new URL(url), "GET")).resolves.toMatchObject({
            accessToken: "old-access-token",
        });
        expect((await getAuthenticationToken(new URL(destination), "GET"))?.accessToken).toBeFalsy();
    });

    it("does not retry with stored credentials after an HTTPS to HTTP redirect", async () => {
        const destination = "http://other.example.org/book";
        await httpSetAuthenticationToken({
            accessToken: "destination-token",
            opdsAuthenticationUrl: "http://other.example.org/authentication",
            tokenType: "Bearer",
        });
        fetchWithCookieMock.mockResolvedValueOnce(response(401, {}, destination));

        const result = await httpGet(url);

        expect(result.statusCode).toBe(401);
        expect(fetchWithCookieMock).toHaveBeenCalledTimes(1);
        await expect(getAuthenticationToken(new URL(destination), "GET")).resolves.toMatchObject({
            accessToken: "destination-token",
        });
    });
});
