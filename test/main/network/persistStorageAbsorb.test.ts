import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { CookieJar } from "tough-cookie";

let mockDecryptUnavailable = false;
let mockEncryptionUnavailable = false;
let mockDecryptGate: Promise<void> | undefined;
let mockDecryptStarted: (() => void) | undefined;
let mockNodeFetchResponse: unknown;
let mockNodeFetchGate: Promise<void> | undefined;
let mockNodeFetchStarted: (() => void) | undefined;
let mockFetchCookieOnCreate: (() => void) | undefined;

jest.mock("electron", () => ({
    safeStorage: {
        isAsyncEncryptionAvailable: async () => !mockEncryptionUnavailable,
        encryptStringAsync: async (plainText: string) => {
            if (mockEncryptionUnavailable) {
                throw new Error("encryption unavailable");
            }
            return Buffer.from(`safe:${plainText}`, "utf8");
        },
        decryptStringAsync: async (encrypted: Buffer) => {
            if (mockEncryptionUnavailable || mockDecryptUnavailable) {
                throw Object.assign(new Error("resource busy"), { code: "EBUSY" });
            }
            if (mockDecryptGate) {
                mockDecryptStarted?.();
                mockDecryptStarted = undefined;
                await mockDecryptGate;
            }
            const value = encrypted.toString("utf8");
            if (!value.startsWith("safe:")) {
                throw new Error("invalid encrypted payload");
            }
            return { result: value.slice("safe:".length), shouldReEncrypt: false };
        },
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

    return {
        __esModule: true,
        AbortError,
        Headers,
        default: jest.fn(async () => {
            if (mockNodeFetchGate) {
                mockNodeFetchStarted?.();
                mockNodeFetchStarted = undefined;
                await mockNodeFetchGate;
            }
            return mockNodeFetchResponse;
        }),
    };
});

jest.mock("../../../src/main/network/proxy-agent", () => ({
    ProxyAgent: class ProxyAgent {
        public readonly options: Record<string, unknown>;

        constructor(options: Record<string, unknown>) {
            this.options = options;
        }
    },
}));

const mockPath = (filePath: string) => ({
    diMainGet: () => {
        throw new Error("No store in this isolated test");
    },
    cookiejarFilePath: filePath,
    opdsAuthFilePath: filePath,
});

const makeHttpResponse = (status: number, url: string, body?: unknown) => {
    const response = {
        ok: status >= 200 && status < 300,
        status,
        statusText: "",
        url,
        headers: {
            get: (): null => null,
            raw: (): Record<string, never> => ({}),
        },
        json: async () => body,
        clone: (): unknown => response,
    };
    return response;
};

describe("startup persistence absorb", () => {
    let tempDir: string;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-persist-absorb-"));
    });

    afterEach(() => {
        mockDecryptUnavailable = false;
        mockEncryptionUnavailable = false;
        mockDecryptGate = undefined;
        mockDecryptStarted = undefined;
        mockNodeFetchResponse = undefined;
        mockNodeFetchGate = undefined;
        mockNodeFetchStarted = undefined;
        mockFetchCookieOnCreate = undefined;
        jest.resetModules();
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    const quarantinedFiles = () =>
        fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"));

    it("quarantines a corrupt OPDS authentication token safe file without writing empty storage", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        fs.writeFileSync(safeStorageFilePath, "corrupted");

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const { absorbDBToJson, getAuthenticationToken } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toBeUndefined();
        const quarantined = quarantinedFiles();
        expect(quarantined).toHaveLength(1);
        expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("corrupted");
    });

    it("quarantines corrupt OPDS authentication token storage with valid encryption but invalid JSON", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        fs.writeFileSync(safeStorageFilePath, "safe:not-json");

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const { absorbDBToJson } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        const quarantined = quarantinedFiles();
        expect(quarantined).toHaveLength(1);
        expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("safe:not-json");
    });

    it("quarantines an invalid OPDS authentication token safe file and removes stale legacy data", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const { encryptPersistLegacy } = await import("readium-desktop/main/fs/persistCrypto");
        const legacyData = JSON.stringify({
            [`CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`]: {
                accessToken: "legacy-token",
                opdsAuthenticationUrl: "https://example.org/auth",
            },
        });
        const legacyEncrypted = encryptPersistLegacy(
            legacyData,
            "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN",
            legacyFilePath,
        );
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        fs.writeFileSync(safeStorageFilePath, "safe:not-json");

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const { absorbDBToJson } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        const quarantined = quarantinedFiles();
        expect(quarantined).toHaveLength(1);
        expect(quarantined[0].startsWith("opds_auth.safe.json.")).toBe(true);
        expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("safe:not-json");
    });

    it("keeps valid OPDS tokens when one stored entry is invalid", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const keyB = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("b.example.org").toString("base64")}`;
        const keyC = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("c.example.org").toString("base64")}`;
        const keyD = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("d.example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "token-a", opdsAuthenticationUrl: "https://a.example.org/auth" },
            [keyB]: ["token-b"],
            [keyC]: { accessToken: 123, opdsAuthenticationUrl: "https://c.example.org/auth" },
            [keyD]: { accessToken: "token-d", pkce: "yes" },
            "unexpected-key": { accessToken: "ignored" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const { absorbDBToJson, getAuthenticationToken } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();

        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toMatchObject({
            accessToken: "token-a",
        });
        await expect(getAuthenticationToken(new URL("https://b.example.org/"))).resolves.toBeUndefined();
        await expect(getAuthenticationToken(new URL("https://c.example.org/"))).resolves.toBeUndefined();
        await expect(getAuthenticationToken(new URL("https://d.example.org/"))).resolves.toBeUndefined();
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
        expect(quarantinedFiles()).toHaveLength(0);
    });

    it("quarantines a corrupt OPDS authentication token safe file when updating tokens", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        fs.writeFileSync(safeStorageFilePath, "corrupted");

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            deleteAuthenticationToken,
            getAuthenticationToken,
            httpSetAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        await httpSetAuthenticationToken({
            accessToken: "token",
            opdsAuthenticationUrl: "https://example.org/auth",
        });
        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toMatchObject({
            accessToken: "token",
        });
        expect(quarantinedFiles()).toHaveLength(1);

        await deleteAuthenticationToken("example.org");

        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toBeUndefined();
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:{}");
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(quarantinedFiles()).toHaveLength(0);
    });

    it("quarantines a corrupt cookie jar safe file without writing an empty jar", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        fs.writeFileSync(safeStorageFilePath, "corrupted");

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson } = await import("readium-desktop/main/network/fetch");

        await absorbDBToJson();

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        const quarantined = quarantinedFiles();
        expect(quarantined).toHaveLength(1);
        expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("corrupted");
    });

    it("quarantines cookie jar storage with valid encryption but invalid JSON", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        fs.writeFileSync(safeStorageFilePath, "safe:not-json");

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson } = await import("readium-desktop/main/network/fetch");

        await absorbDBToJson();

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        const quarantined = quarantinedFiles();
        expect(quarantined).toHaveLength(1);
        expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("safe:not-json");
    });

    it("treats a 0-byte legacy OPDS authentication token file as empty without writing storage", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        fs.writeFileSync(legacyFilePath, Buffer.alloc(0));

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const { absorbDBToJson, getAuthenticationToken } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toBeUndefined();
    });

    it("treats a 0-byte legacy cookie jar file as empty without writing storage", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        fs.writeFileSync(legacyFilePath, Buffer.alloc(0));

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson } = await import("readium-desktop/main/network/fetch");

        await absorbDBToJson();

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(quarantinedFiles()).toHaveLength(0);
    });

    it("removes legacy and safe OPDS auth files on explicit wipe", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const { encryptPersistLegacy } = await import("readium-desktop/main/fs/persistCrypto");
        const legacyData = JSON.stringify({
            [`CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`]: {
                accessToken: "legacy-token",
                opdsAuthenticationUrl: "https://example.org/auth",
            },
        });
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(legacyData, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN", legacyFilePath),
        );

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const { absorbDBToJson, getAuthenticationToken, wipeAuthenticationTokenStorage } =
            await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
        fs.writeFileSync(`${safeStorageFilePath}.123.abc.corrupt`, "quarantined");

        await wipeAuthenticationTokenStorage();

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(quarantinedFiles()).toHaveLength(0);
        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toBeUndefined();
    });

    it("does not resurrect OPDS auth storage when token deletion races an explicit wipe", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: { accessToken: "token-a", opdsAuthenticationUrl: "https://a.example.org/auth" },
        });
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            deleteAuthenticationToken,
            flushPendingAuthenticationTokens,
            wipeAuthenticationTokenStorage,
        } = await import("readium-desktop/main/network/http");

        let releaseDecrypt!: () => void;
        mockDecryptGate = new Promise<void>((resolve) => {
            releaseDecrypt = resolve;
        });
        let decryptStarted!: () => void;
        const decryptStartedPromise = new Promise<void>((resolve) => {
            decryptStarted = resolve;
        });
        mockDecryptStarted = decryptStarted;

        const absorbPromise = absorbDBToJson();
        await decryptStartedPromise;
        const deletePromise = deleteAuthenticationToken("a.example.org");
        const wipePromise = wipeAuthenticationTokenStorage();
        releaseDecrypt();

        await absorbPromise;
        await expect(deletePromise).resolves.toBeUndefined();
        await wipePromise;
        await flushPendingAuthenticationTokens();

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
    });

    it("does not apply a delayed 401 token deletion after an explicit wipe", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: {
                accessToken: "old-token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);

        let releaseResponse!: () => void;
        const responseGate = new Promise<void>((resolve) => {
            releaseResponse = resolve;
        });
        let requestStarted!: () => void;
        const requestStartedPromise = new Promise<void>((resolve) => {
            requestStarted = resolve;
        });
        let requestCount = 0;
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(async (url: string) => {
                if (requestCount++ === 0) {
                    requestStarted();
                    await responseGate;
                    return makeHttpResponse(401, url);
                }
                return makeHttpResponse(200, url);
            }),
        }));
        const {
            absorbDBToJson,
            getAuthenticationToken,
            httpGet,
            httpSetAuthenticationToken,
            wipeAuthenticationTokenStorage,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const requestPromise = httpGet("https://a.example.org/resource");
        await requestStartedPromise;
        await wipeAuthenticationTokenStorage();
        await httpSetAuthenticationToken({
            accessToken: "new-token",
            opdsAuthenticationUrl: "https://a.example.org/auth",
        });
        releaseResponse();
        await requestPromise;

        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toMatchObject({
            accessToken: "new-token",
        });
        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: {
                accessToken: "new-token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
    });

    it("does not delete credentials saved by a newer login when an older request returns 401", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: {
                accessToken: "old-token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);

        let releaseResponse!: () => void;
        const responseGate = new Promise<void>((resolve) => {
            releaseResponse = resolve;
        });
        let requestStarted!: () => void;
        const requestStartedPromise = new Promise<void>((resolve) => {
            requestStarted = resolve;
        });
        let requestCount = 0;
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(async (url: string) => {
                if (requestCount++ === 0) {
                    requestStarted();
                    await responseGate;
                    return makeHttpResponse(401, url);
                }
                return makeHttpResponse(200, url);
            }),
        }));
        const {
            absorbDBToJson,
            getAuthenticationToken,
            httpGet,
            httpSetAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const requestPromise = httpGet("https://a.example.org/resource");
        await requestStartedPromise;
        await httpSetAuthenticationToken({
            accessToken: "new-token",
            opdsAuthenticationUrl: "https://a.example.org/auth",
        });
        releaseResponse();
        const result = await requestPromise;

        expect(result.statusCode).toBe(200);
        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toMatchObject({
            accessToken: "new-token",
        });
        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: {
                accessToken: "new-token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
    });

    it("shares a single refresh between concurrent requests", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: {
                accessToken: "old-token",
                refreshToken: "refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);

        let releaseRefresh!: () => void;
        const refreshGate = new Promise<void>((resolve) => {
            releaseRefresh = resolve;
        });
        let refreshStarted!: () => void;
        const refreshStartedPromise = new Promise<void>((resolve) => {
            refreshStarted = resolve;
        });
        let refreshCount = 0;
        const requestCounts: Record<string, number> = {};
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(async (url: string) => {
                if (url === "https://a.example.org/token") {
                    refreshCount++;
                    refreshStarted();
                    await refreshGate;
                    return makeHttpResponse(200, url, {
                        access_token: "refreshed-token",
                        refresh_token: "refreshed-refresh-token",
                    });
                }
                requestCounts[url] = (requestCounts[url] || 0) + 1;
                return makeHttpResponse(requestCounts[url] === 1 ? 401 : 200, url);
            }),
        }));
        const {
            absorbDBToJson,
            getAuthenticationToken,
            httpGet,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const firstRequest = httpGet("https://a.example.org/first");
        await refreshStartedPromise;
        const secondRequest = httpGet("https://a.example.org/second");
        // Let the second request reach the shared refresh before releasing it.
        await new Promise((resolve) => setTimeout(resolve, 10));
        releaseRefresh();
        await expect(firstRequest).resolves.toMatchObject({ statusCode: 200 });
        await expect(secondRequest).resolves.toMatchObject({ statusCode: 200 });

        expect(refreshCount).toBe(1);
        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toMatchObject({
            accessToken: "refreshed-token",
            refreshToken: "refreshed-refresh-token",
        });
        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: {
                accessToken: "refreshed-token",
                refreshToken: "refreshed-refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
    });

    it("shares a single refresh between concurrent GET and PUT requests", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: {
                accessToken: "old-token",
                refreshToken: "refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);

        let releaseRefresh!: () => void;
        const refreshGate = new Promise<void>((resolve) => {
            releaseRefresh = resolve;
        });
        let refreshStarted!: () => void;
        const refreshStartedPromise = new Promise<void>((resolve) => {
            refreshStarted = resolve;
        });
        let refreshCount = 0;
        let refreshRedirect: unknown = "manual";
        const requestCounts: Record<string, number> = {};
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(async (url: string, options?: { method?: string; redirect?: unknown }) => {
                if (url === "https://a.example.org/token") {
                    refreshCount++;
                    refreshRedirect = options?.redirect;
                    refreshStarted();
                    await refreshGate;
                    return makeHttpResponse(200, url, {
                        access_token: "refreshed-token",
                        refresh_token: "refreshed-refresh-token",
                    });
                }
                const method = options?.method || "get";
                requestCounts[method] = (requestCounts[method] || 0) + 1;
                return makeHttpResponse(requestCounts[method] === 1 ? 401 : 200, url);
            }),
        }));
        const {
            absorbDBToJson,
            getAuthenticationToken,
            httpGet,
            httpPutWithAuth,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const getRequest = httpGet("https://a.example.org/resource");
        await refreshStartedPromise;
        const putRequest = httpPutWithAuth("https://a.example.org/resource", { body: "progression" });
        // Let the PUT request reach the shared refresh before releasing it.
        await new Promise((resolve) => setTimeout(resolve, 10));
        releaseRefresh();
        await expect(getRequest).resolves.toMatchObject({ statusCode: 200 });
        await expect(putRequest).resolves.toMatchObject({ statusCode: 200 });

        expect(refreshCount).toBe(1);
        expect(refreshRedirect).toBeUndefined();
        expect(requestCounts).toEqual({ get: 2, put: 2 });
        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toMatchObject({
            accessToken: "refreshed-token",
            refreshToken: "refreshed-refresh-token",
        });
    });

    it("commits refreshed tokens even when the retried request still fails", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: {
                accessToken: "old-token",
                refreshToken: "refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(async (url: string) => {
                if (url === "https://a.example.org/token") {
                    return makeHttpResponse(200, url, {
                        access_token: "refreshed-token",
                        refresh_token: "refreshed-refresh-token",
                    });
                }
                return makeHttpResponse(401, url);
            }),
        }));
        const {
            absorbDBToJson,
            getAuthenticationToken,
            httpGet,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        await expect(httpGet("https://a.example.org/resource")).resolves.toMatchObject({ statusCode: 401 });

        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toMatchObject({
            accessToken: "refreshed-token",
            refreshToken: "refreshed-refresh-token",
        });
        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: {
                accessToken: "refreshed-token",
                refreshToken: "refreshed-refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
    });

    it("follows redirects for GET token refreshes", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: {
                accessToken: "old-token",
                refreshToken: "refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        let refreshRedirect: unknown = "manual";
        let resourceRequestCount = 0;
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(async (url: string, options?: { redirect?: unknown }) => {
                if (url === "https://a.example.org/token") {
                    refreshRedirect = options?.redirect;
                    return makeHttpResponse(200, url, { access_token: "refreshed-token" });
                }
                return makeHttpResponse(resourceRequestCount++ === 0 ? 401 : 200, url);
            }),
        }));
        const {
            absorbDBToJson,
            httpGet,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        await expect(httpGet("https://a.example.org/resource")).resolves.toMatchObject({ statusCode: 200 });
        expect(refreshRedirect).toBeUndefined();
    });

    it("does not overwrite recovered OPDS credentials with a tokenless login placeholder", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: {
                accessToken: "stored-token",
                refreshToken: "stored-refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            getAuthenticationToken,
            httpSetAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        mockDecryptUnavailable = true;
        await httpSetAuthenticationToken({
            id: "a.example.org",
            opdsAuthenticationUrl: "https://a.example.org/auth",
            tokenType: "Bearer",
            refreshUrl: "https://a.example.org/token",
        });

        mockDecryptUnavailable = false;
        await absorbDBToJson();

        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toMatchObject({
            accessToken: "stored-token",
            refreshToken: "stored-refresh-token",
        });
        expect(JSON.parse(fs.readFileSync(safeStorageFilePath, "utf8").replace(/^safe:/, ""))).toEqual({
            [keyA]: {
                accessToken: "stored-token",
                refreshToken: "stored-refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
    });

    it("does not resurrect OPDS auth storage when a token refresh finishes after an explicit wipe", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: {
                accessToken: "old-token",
                refreshToken: "refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);

        let releaseRefresh!: () => void;
        const refreshGate = new Promise<void>((resolve) => {
            releaseRefresh = resolve;
        });
        let refreshStarted!: () => void;
        const refreshStartedPromise = new Promise<void>((resolve) => {
            refreshStarted = resolve;
        });
        let requestCount = 0;
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(async (url: string) => {
                if (url === "https://a.example.org/token") {
                    refreshStarted();
                    await refreshGate;
                    return makeHttpResponse(200, url, {
                        access_token: "refreshed-token",
                        refresh_token: "refreshed-refresh-token",
                    });
                }
                if (requestCount++ === 0) {
                    return makeHttpResponse(401, url);
                }
                return makeHttpResponse(200, url);
            }),
        }));
        const {
            absorbDBToJson,
            getAuthenticationToken,
            httpGet,
            wipeAuthenticationTokenStorage,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const requestPromise = httpGet("https://a.example.org/resource");
        await refreshStartedPromise;
        await wipeAuthenticationTokenStorage();
        releaseRefresh();
        await expect(requestPromise).resolves.toMatchObject({ statusCode: 401 });

        expect(requestCount).toBe(1);
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toBeUndefined();
    });

    it("does not resurrect OPDS auth storage when a token refresh finishes after logout", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: {
                accessToken: "old-token",
                refreshToken: "refresh-token",
                refreshUrl: "https://a.example.org/token",
                opdsAuthenticationUrl: "https://a.example.org/auth",
            },
        });
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);

        let releaseRefresh!: () => void;
        const refreshGate = new Promise<void>((resolve) => {
            releaseRefresh = resolve;
        });
        let refreshStarted!: () => void;
        const refreshStartedPromise = new Promise<void>((resolve) => {
            refreshStarted = resolve;
        });
        let requestCount = 0;
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(async (url: string) => {
                if (url === "https://a.example.org/token") {
                    refreshStarted();
                    await refreshGate;
                    return makeHttpResponse(200, url, {
                        access_token: "refreshed-token",
                        refresh_token: "refreshed-refresh-token",
                    });
                }
                if (requestCount++ === 0) {
                    return makeHttpResponse(401, url);
                }
                return makeHttpResponse(200, url);
            }),
        }));
        const {
            absorbDBToJson,
            deleteAuthenticationToken,
            getAuthenticationToken,
            httpGet,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const requestPromise = httpGet("https://a.example.org/resource");
        await refreshStartedPromise;
        await deleteAuthenticationToken("a.example.org");
        releaseRefresh();
        await requestPromise;

        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toBeUndefined();
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:{}");
        expect(fs.existsSync(legacyFilePath)).toBe(false);
    });

    it("removes legacy OPDS auth file while keeping other hosts in safe storage on logout", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const { encryptPersistLegacy, readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const keyB = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("b.example.org").toString("base64")}`;
        const legacyData = JSON.stringify({
            [keyA]: { accessToken: "token-a", opdsAuthenticationUrl: "https://a.example.org/auth" },
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(legacyData, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN", legacyFilePath),
        );

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const { absorbDBToJson, deleteAuthenticationToken } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);

        await deleteAuthenticationToken("a.example.org");

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN");
        expect(persisted.status).toBe("ok");
        expect(JSON.parse(persisted.status === "ok" ? persisted.data : "{}")).toEqual({
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
    });

    it("preserves the live legacy OPDS auth file on logout when Safe Storage is unavailable", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const { encryptPersistLegacy, readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const keyB = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("b.example.org").toString("base64")}`;
        const legacyData = JSON.stringify({
            [keyA]: { accessToken: "token-a", opdsAuthenticationUrl: "https://a.example.org/auth" },
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(legacyData, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN", legacyFilePath),
        );

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const { absorbDBToJson, deleteAuthenticationToken } = await import("readium-desktop/main/network/http");

        mockEncryptionUnavailable = true;
        await absorbDBToJson();
        await deleteAuthenticationToken("a.example.org");

        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN");
        expect(persisted.status).toBe("ok");
        expect(JSON.parse(persisted.status === "ok" ? persisted.data : "{}")).toEqual({
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
    });

    it("preserves other legacy OPDS tokens on 401 token deletion when Safe Storage is unavailable", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const { encryptPersistLegacy, readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const keyB = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("b.example.org").toString("base64")}`;
        const legacyData = JSON.stringify({
            [keyA]: { accessToken: "token-a", opdsAuthenticationUrl: "https://a.example.org/auth" },
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(legacyData, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN", legacyFilePath),
        );

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(async (url: string) => makeHttpResponse(401, url)),
        }));
        const {
            absorbDBToJson,
            getAuthenticationToken,
            httpGet,
        } = await import("readium-desktop/main/network/http");

        mockEncryptionUnavailable = true;
        await absorbDBToJson();
        await expect(httpGet("https://a.example.org/resource")).resolves.toMatchObject({ statusCode: 401 });

        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toBeUndefined();
        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN");
        expect(persisted.status).toBe("ok");
        expect(JSON.parse(persisted.status === "ok" ? persisted.data : "{}")).toEqual({
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
    });

    it("removes legacy and safe cookie jar files on cleanCookieJar", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const { encryptPersistLegacy } = await import("readium-desktop/main/fs/persistCrypto");
        const jar = new CookieJar();
        await jar.setCookie("session=secret; Path=/", "https://example.org/");
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(JSON.stringify(jar.serializeSync()), "CONFIGREPOSITORY_COOKIEJAR", legacyFilePath),
        );

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, cleanCookieJar } = await import("readium-desktop/main/network/fetch");

        await absorbDBToJson();
        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);

        await cleanCookieJar();

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
    });

    it("removes legacy cookie jar file while keeping other hosts' cookies on removeCookiesFromHost", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const { encryptPersistLegacy, readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const jar = new CookieJar();
        await jar.setCookie("session=secret-a; Path=/", "https://a.example.org/");
        await jar.setCookie("session=secret-b; Path=/", "https://b.example.org/");
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(JSON.stringify(jar.serializeSync()), "CONFIGREPOSITORY_COOKIEJAR", legacyFilePath),
        );

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, removeCookiesFromHost } = await import("readium-desktop/main/network/fetch");

        await absorbDBToJson();
        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);

        await removeCookiesFromHost("a.example.org");

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_COOKIEJAR");
        expect(persisted.status).toBe("ok");
        const restoredJar = CookieJar.deserializeSync(persisted.status === "ok" ? persisted.data : "{}");
        await expect(restoredJar.getCookies("https://a.example.org/")).resolves.toHaveLength(0);
        await expect(restoredJar.getCookies("https://b.example.org/")).resolves.toHaveLength(1);
    });

    it("preserves a newer OPDS token stored during a transient read failure after recovery", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        const keyB = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("other.example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "old-token", opdsAuthenticationUrl: "https://example.org/auth" },
            [keyB]: { accessToken: "other-token", opdsAuthenticationUrl: "https://other.example.org/auth" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            getAuthenticationToken,
            httpSetAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        mockDecryptUnavailable = true;
        await httpSetAuthenticationToken({
            accessToken: "new-token",
            opdsAuthenticationUrl: "https://example.org/auth",
        });

        mockDecryptUnavailable = false;
        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toMatchObject({
            accessToken: "new-token",
        });
        await expect(getAuthenticationToken(new URL("https://other.example.org/"))).resolves.toMatchObject({
            accessToken: "other-token",
        });

        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: { accessToken: "new-token", opdsAuthenticationUrl: "https://example.org/auth" },
            [keyB]: { accessToken: "other-token", opdsAuthenticationUrl: "https://other.example.org/auth" },
        });
    });

    it("does not let a slow recovery read overwrite a token saved while init is in flight", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "old-token", opdsAuthenticationUrl: "https://example.org/auth" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            getAuthenticationToken,
            httpSetAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        mockDecryptUnavailable = true;
        await httpSetAuthenticationToken({
            accessToken: "saved-while-unreadable",
            opdsAuthenticationUrl: "https://example.org/auth",
        });

        let releaseDecrypt!: () => void;
        mockDecryptGate = new Promise<void>((resolve) => {
            releaseDecrypt = resolve;
        });
        const decryptStarted = new Promise<void>((resolve) => {
            mockDecryptStarted = resolve;
        });
        mockDecryptUnavailable = false;

        try {
            const recovery = getAuthenticationToken(new URL("https://example.org/"));
            await decryptStarted;
            const update = httpSetAuthenticationToken({
                accessToken: "saved-during-recovery",
                opdsAuthenticationUrl: "https://example.org/auth",
            });
            releaseDecrypt();
            await Promise.all([recovery, update]);
        } finally {
            releaseDecrypt();
        }

        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toMatchObject({
            accessToken: "saved-during-recovery",
        });
        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: { accessToken: "saved-during-recovery", opdsAuthenticationUrl: "https://example.org/auth" },
        });
    });

    it("records pending OPDS token deletion while unreadable and applies it on recovery", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const { encryptPersistLegacy, readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const keyB = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("b.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: { accessToken: "token-a", opdsAuthenticationUrl: "https://a.example.org/auth" },
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(storageData, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN", legacyFilePath),
        );
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            deleteAuthenticationToken,
            getAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        mockDecryptUnavailable = true;
        await expect(deleteAuthenticationToken("a.example.org")).rejects.toThrow("unreadable");
        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toBeUndefined();

        mockDecryptUnavailable = false;
        await absorbDBToJson();

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN");
        expect(persisted.status).toBe("ok");
        expect(JSON.parse(persisted.status === "ok" ? persisted.data : "{}")).toEqual({
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
        await expect(getAuthenticationToken(new URL("https://b.example.org/"))).resolves.toMatchObject({
            accessToken: "token-b",
        });
    });

    it("does not clear a pending OPDS token deletion when a tokenless login placeholder is stored", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const { encryptPersistLegacy, readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: { accessToken: "old-token", opdsAuthenticationUrl: "https://a.example.org/auth" },
        });
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(storageData, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN", legacyFilePath),
        );
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            deleteAuthenticationToken,
            getAuthenticationToken,
            httpSetAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        mockDecryptUnavailable = true;
        await expect(deleteAuthenticationToken("a.example.org")).rejects.toThrow("unreadable");
        await httpSetAuthenticationToken({
            opdsAuthenticationUrl: "https://a.example.org/auth",
        });

        mockDecryptUnavailable = false;
        await absorbDBToJson();

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN");
        expect(persisted.status).toBe("ok");
        expect(JSON.parse(persisted.status === "ok" ? persisted.data : "{}")).toEqual({});
        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toBeUndefined();
    });

    it("removes legacy OPDS auth storage when recovering a pending deletion after quarantine", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const { encryptPersistLegacy } = await import("readium-desktop/main/fs/persistCrypto");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const legacyData = JSON.stringify({
            [keyA]: { accessToken: "token-a", opdsAuthenticationUrl: "https://a.example.org/auth" },
        });
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(legacyData, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN", legacyFilePath),
        );
        fs.writeFileSync(safeStorageFilePath, "corrupted");

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            deleteAuthenticationToken,
            flushPendingAuthenticationTokens,
            getAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        mockDecryptUnavailable = true;
        await expect(deleteAuthenticationToken("a.example.org")).rejects.toThrow("unreadable");

        mockDecryptUnavailable = false;
        await absorbDBToJson();
        await flushPendingAuthenticationTokens();

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({});
        await expect(getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toBeUndefined();
        expect(quarantinedFiles()).toHaveLength(0);
    });

    it("retains failed OPDS token writes after initialization and flushes them on shutdown", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            flushPendingAuthenticationTokens,
            httpSetAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("rename failed"));
        try {
            await httpSetAuthenticationToken({
                accessToken: "token",
                opdsAuthenticationUrl: "https://example.org/auth",
            });
        } finally {
            renameSpy.mockRestore();
        }
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);

        await flushPendingAuthenticationTokens();
        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: { accessToken: "token", opdsAuthenticationUrl: "https://example.org/auth" },
        });
    });

    it("reports pending OPDS tokens when flushing while storage stays unreadable", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "stored-token", opdsAuthenticationUrl: "https://example.org/auth" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            flushPendingAuthenticationTokens,
            httpSetAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        mockDecryptUnavailable = true;
        await httpSetAuthenticationToken({
            accessToken: "in-memory-token",
            opdsAuthenticationUrl: "https://example.org/auth",
        });

        await expect(flushPendingAuthenticationTokens()).rejects.toThrow("unreadable");
    });

    it("retains failed OPDS token deletions after initialization and flushes them on shutdown", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: { accessToken: "token", opdsAuthenticationUrl: "https://example.org/auth" },
        });
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            deleteAuthenticationToken,
            flushPendingAuthenticationTokens,
            getAuthenticationToken,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("rename failed"));
        try {
            await expect(deleteAuthenticationToken("example.org")).rejects.toThrow("rename failed");
        } finally {
            renameSpy.mockRestore();
        }
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${storageData}`);

        await flushPendingAuthenticationTokens();
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:{}");
        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toBeUndefined();
    });

    it("retries an OPDS token wipe on shutdown flush after removal fails", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "token", opdsAuthenticationUrl: "https://example.org/auth" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            flushPendingAuthenticationTokens,
            getAuthenticationToken,
            wipeAuthenticationTokenStorage,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const removeSpy = jest.spyOn(fs.promises, "rm").mockRejectedValueOnce(new Error("remove failed"));
        try {
            await expect(wipeAuthenticationTokenStorage()).rejects.toThrow("remove failed");
        } finally {
            removeSpy.mockRestore();
        }
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);

        await flushPendingAuthenticationTokens();

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toBeUndefined();
    });

    it("preserves newer in-memory cookies when recovering pending host deletions", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=old; Path=/", "https://a.example.org/");
        await jar.setCookie("session=keep; Path=/", "https://b.example.org/");
        const storageData = JSON.stringify(jar.serializeSync());
        fs.writeFileSync(
            legacyFilePath,
            (await import("readium-desktop/main/fs/persistCrypto")).encryptPersistLegacy(
                storageData,
                "CONFIGREPOSITORY_COOKIEJAR",
                legacyFilePath,
            ),
        );
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, fetchWithCookie, removeCookiesFromHost } =
            await import("readium-desktop/main/network/fetch");
        mockNodeFetchResponse = {
            status: 200,
            url: "https://a.example.org/",
            headers: {
                raw: () => ({ "set-cookie": ["session=renewed; Path=/"] }),
            },
        };

        mockDecryptUnavailable = true;
        await absorbDBToJson();
        await expect(removeCookiesFromHost("a.example.org")).rejects.toThrow("unreadable");
        await fetchWithCookie("https://a.example.org/");

        mockDecryptUnavailable = false;
        await absorbDBToJson();

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        const { readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_COOKIEJAR");
        expect(persisted.status).toBe("ok");
        const restoredJar = CookieJar.deserializeSync(persisted.status === "ok" ? persisted.data : "{}");
        await expect(restoredJar.getCookies("https://a.example.org/")).resolves.toMatchObject([{ value: "renewed" }]);
        await expect(restoredJar.getCookies("https://b.example.org/")).resolves.toMatchObject([{ value: "keep" }]);
    });

    it("persists cookies set while the jar was unreadable once recovery succeeds without losing newer values", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=old; Path=/", "https://example.org/");
        await jar.setCookie("other=keep; Path=/", "https://other.example.org/");
        const storageData = JSON.stringify(jar.serializeSync());
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, fetchWithCookie } = await import("readium-desktop/main/network/fetch");
        mockNodeFetchResponse = {
            status: 200,
            url: "https://example.org/",
            headers: {
                raw: () => ({ "set-cookie": ["session=new; Path=/"] }),
            },
        };

        mockDecryptUnavailable = true;
        await absorbDBToJson();
        await fetchWithCookie("https://example.org/");
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${storageData}`);

        mockDecryptUnavailable = false;
        await fetchWithCookie("https://example.org/");

        const { readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_COOKIEJAR");
        expect(persisted.status).toBe("ok");
        const restoredJar = CookieJar.deserializeSync(persisted.status === "ok" ? persisted.data : "{}");
        await expect(restoredJar.getCookies("https://example.org/")).resolves.toMatchObject([{ value: "new" }]);
        await expect(restoredJar.getCookies("https://other.example.org/")).resolves.toMatchObject([{ value: "keep" }]);
    });

    it("records pending cookie deletion while unreadable and applies it on recovery", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const { encryptPersistLegacy, readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const jar = new CookieJar();
        await jar.setCookie("session=secret-a; Path=/", "https://a.example.org/");
        await jar.setCookie("session=secret-b; Path=/", "https://b.example.org/");
        const storageData = JSON.stringify(jar.serializeSync());
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(storageData, "CONFIGREPOSITORY_COOKIEJAR", legacyFilePath),
        );
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, removeCookiesFromHost } = await import("readium-desktop/main/network/fetch");

        mockDecryptUnavailable = true;
        await absorbDBToJson();
        await expect(removeCookiesFromHost("a.example.org")).rejects.toThrow("unreadable");

        mockDecryptUnavailable = false;
        await absorbDBToJson();

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_COOKIEJAR");
        expect(persisted.status).toBe("ok");
        const restoredJar = CookieJar.deserializeSync(persisted.status === "ok" ? persisted.data : "{}");
        await expect(restoredJar.getCookies("https://a.example.org/")).resolves.toHaveLength(0);
        await expect(restoredJar.getCookies("https://b.example.org/")).resolves.toHaveLength(1);
    });

    it("retries transient cookie jar read failures and persists once readable", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret-a; Path=/", "https://a.example.org/");
        await jar.setCookie("session=secret-b; Path=/", "https://b.example.org/");
        const originalContent = `safe:${JSON.stringify(jar.serializeSync())}`;
        fs.writeFileSync(safeStorageFilePath, originalContent);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, removeCookiesFromHost } = await import("readium-desktop/main/network/fetch");

        mockDecryptUnavailable = true;
        await absorbDBToJson();
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(originalContent);

        mockDecryptUnavailable = false;
        await removeCookiesFromHost("a.example.org");

        const { readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_COOKIEJAR");
        expect(persisted.status).toBe("ok");
        const restoredJar = CookieJar.deserializeSync(persisted.status === "ok" ? persisted.data : "{}");
        await expect(restoredJar.getCookies("https://a.example.org/")).resolves.toHaveLength(0);
        await expect(restoredJar.getCookies("https://b.example.org/")).resolves.toHaveLength(1);
    });

    it("resolves startup when persisting recovered cookie changes fails", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret-a; Path=/", "https://a.example.org/");
        await jar.setCookie("session=secret-b; Path=/", "https://b.example.org/");
        const storageData = JSON.stringify(jar.serializeSync());
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, removeCookiesFromHost } = await import("readium-desktop/main/network/fetch");

        mockDecryptUnavailable = true;
        await absorbDBToJson();
        await expect(removeCookiesFromHost("a.example.org")).rejects.toThrow("unreadable");

        mockDecryptUnavailable = false;
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("rename failed"));
        try {
            await expect(absorbDBToJson()).resolves.toBeUndefined();
        } finally {
            renameSpy.mockRestore();
        }
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${storageData}`);
    });

    it("does not resurrect cookie jar storage when host removal races cleanCookieJar", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret; Path=/", "https://a.example.org/");
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify(jar.serializeSync())}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, cleanCookieJar, removeCookiesFromHost } =
            await import("readium-desktop/main/network/fetch");

        mockDecryptUnavailable = true;
        await absorbDBToJson();

        let releaseDecrypt!: () => void;
        mockDecryptGate = new Promise<void>((resolve) => {
            releaseDecrypt = resolve;
        });
        let decryptStarted!: () => void;
        const decryptStartedPromise = new Promise<void>((resolve) => {
            decryptStarted = resolve;
        });
        mockDecryptStarted = decryptStarted;
        mockDecryptUnavailable = false;

        const removePromise = removeCookiesFromHost("a.example.org");
        await decryptStartedPromise;
        const cleanPromise = cleanCookieJar();
        releaseDecrypt();

        await removePromise;
        await cleanPromise;

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
    });

    it("does not resurrect cookie jar storage when persistence races cleanCookieJar", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret; Path=/", "https://a.example.org/");
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify(jar.serializeSync())}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, cleanCookieJar, fetchCookieJarPersistence } =
            await import("readium-desktop/main/network/fetch");

        mockDecryptUnavailable = true;
        await absorbDBToJson();

        let releaseDecrypt!: () => void;
        mockDecryptGate = new Promise<void>((resolve) => {
            releaseDecrypt = resolve;
        });
        let decryptStarted!: () => void;
        const decryptStartedPromise = new Promise<void>((resolve) => {
            decryptStarted = resolve;
        });
        mockDecryptStarted = decryptStarted;
        mockDecryptUnavailable = false;

        const persistPromise = fetchCookieJarPersistence();
        await decryptStartedPromise;
        const cleanPromise = cleanCookieJar();
        releaseDecrypt();

        await persistPromise;
        await cleanPromise;

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
    });

    it("does not resurrect cookie jar storage when recovery starts during cleanCookieJar", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret; Path=/", "https://a.example.org/");
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify(jar.serializeSync())}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);

        let releaseClear!: () => void;
        const clearGate = new Promise<void>((resolve) => {
            releaseClear = resolve;
        });
        let clearStarted!: () => void;
        const clearStartedPromise = new Promise<void>((resolve) => {
            clearStarted = resolve;
        });
        jest.doMock("tough-cookie", () => {
            const actual = jest.requireActual("tough-cookie") as typeof import("tough-cookie");
            return {
                ...actual,
                CookieJar: class extends actual.CookieJar {
                    public async removeAllCookies() {
                        clearStarted();
                        await clearGate;
                        return super.removeAllCookies();
                    }
                },
            };
        });
        const { absorbDBToJson, cleanCookieJar } = await import("readium-desktop/main/network/fetch");

        mockDecryptUnavailable = true;
        await absorbDBToJson();
        mockDecryptUnavailable = false;

        let releaseDecrypt!: () => void;
        mockDecryptGate = new Promise<void>((resolve) => {
            releaseDecrypt = resolve;
        });
        let decryptStarted!: () => void;
        const decryptStartedPromise = new Promise<void>((resolve) => {
            decryptStarted = resolve;
        });
        mockDecryptStarted = decryptStarted;

        try {
            const cleanPromise = cleanCookieJar();
            await clearStartedPromise;
            const recoveryPromise = absorbDBToJson();
            await Promise.race([
                decryptStartedPromise,
                new Promise<void>((resolve) => setTimeout(resolve, 20)),
            ]);
            releaseClear();
            await new Promise<void>((resolve) => setImmediate(resolve));
            releaseDecrypt();
            await Promise.all([cleanPromise, recoveryPromise]);
        } finally {
            releaseClear();
            releaseDecrypt();
        }

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
    });

    it("does not persist cookies from an in-flight response that arrives after cleanCookieJar", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=old; Path=/", "https://a.example.org/");
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify(jar.serializeSync())}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, cleanCookieJar, fetchCookieJarPersistence, fetchWithCookie } =
            await import("readium-desktop/main/network/fetch");
        mockNodeFetchResponse = {
            status: 200,
            url: "https://a.example.org/",
            headers: {
                raw: () => ({ "set-cookie": ["late=secret; Path=/"] }),
            },
        };
        await absorbDBToJson();

        let releaseResponse!: () => void;
        mockNodeFetchGate = new Promise<void>((resolve) => {
            releaseResponse = resolve;
        });
        let responseStarted!: () => void;
        const responseStartedPromise = new Promise<void>((resolve) => {
            responseStarted = resolve;
        });
        mockNodeFetchStarted = responseStarted;

        const fetchPromise = fetchWithCookie("https://a.example.org/");
        await responseStartedPromise;
        await cleanCookieJar();
        releaseResponse();
        await fetchPromise;
        await fetchCookieJarPersistence();

        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
        const { readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_COOKIEJAR");
        expect(persisted.status).toBe("ok");
        const restoredJar = CookieJar.deserializeSync(persisted.status === "ok" ? persisted.data : "{}");
        await expect(restoredJar.getCookies("https://a.example.org/")).resolves.toHaveLength(0);
    });

    it("retries a failed cookie jar wipe on shutdown without reloading wiped cookies", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret; Path=/", "https://a.example.org/");
        const storageData = JSON.stringify(jar.serializeSync());
        const { encryptPersistLegacy } = await import("readium-desktop/main/fs/persistCrypto");
        fs.writeFileSync(
            legacyFilePath,
            encryptPersistLegacy(storageData, "CONFIGREPOSITORY_COOKIEJAR", legacyFilePath),
        );
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, cleanCookieJar, fetchCookieJarPersistence, fetchWithCookie } =
            await import("readium-desktop/main/network/fetch");
        mockNodeFetchResponse = {
            status: 200,
            url: "https://a.example.org/",
            headers: {
                raw: () => ({ "set-cookie": ["fresh=1; Path=/"] }),
            },
        };

        await absorbDBToJson();
        const removeSpy = jest.spyOn(fs.promises, "rm").mockRejectedValueOnce(new Error("remove failed"));
        try {
            await expect(cleanCookieJar()).rejects.toThrow("remove failed");
        } finally {
            removeSpy.mockRestore();
        }
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
        expect(fs.existsSync(legacyFilePath)).toBe(true);

        await fetchWithCookie("https://a.example.org/");
        await fetchCookieJarPersistence();

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        const { readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_COOKIEJAR");
        expect(persisted.status).toBe("ok");
        const restoredJar = CookieJar.deserializeSync(persisted.status === "ok" ? persisted.data : "{}");
        const cookies = await restoredJar.getCookies("https://a.example.org/");
        expect(cookies.map((cookie) => cookie.key)).toEqual(["fresh"]);
    });

    it("preserves OPDS credentials saved to the legacy fallback after a failed wipe", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "old-token", opdsAuthenticationUrl: "https://example.org/auth" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            flushPendingAuthenticationTokens,
            httpSetAuthenticationToken,
            wipeAuthenticationTokenStorage,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const removeSpy = jest.spyOn(fs.promises, "rm").mockRejectedValueOnce(new Error("remove failed"));
        try {
            await expect(wipeAuthenticationTokenStorage()).rejects.toThrow("remove failed");
        } finally {
            removeSpy.mockRestore();
        }

        mockEncryptionUnavailable = true;
        await httpSetAuthenticationToken({
            accessToken: "new-token",
            opdsAuthenticationUrl: "https://example.org/auth",
        });
        expect(fs.existsSync(legacyFilePath)).toBe(true);

        await flushPendingAuthenticationTokens();
        expect(fs.existsSync(legacyFilePath)).toBe(true);
        const future = new Date(Date.now() + 60_000);
        fs.utimesSync(legacyFilePath, future, future);
        const { readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN");
        expect(persisted.status).toBe("ok");
        expect(JSON.parse(persisted.status === "ok" ? persisted.data : "{}")).toEqual({
            [keyA]: { accessToken: "new-token", opdsAuthenticationUrl: "https://example.org/auth" },
        });
    });

    it("persists OPDS credentials saved after a failed wipe during shutdown flush", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "old-token", opdsAuthenticationUrl: "https://example.org/auth" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            flushPendingAuthenticationTokens,
            httpSetAuthenticationToken,
            wipeAuthenticationTokenStorage,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const removeSpy = jest.spyOn(fs.promises, "rm").mockRejectedValueOnce(new Error("remove failed"));
        try {
            await expect(wipeAuthenticationTokenStorage()).rejects.toThrow("remove failed");
        } finally {
            removeSpy.mockRestore();
        }
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("rename failed"));
        try {
            await httpSetAuthenticationToken({
                accessToken: "new-token",
                opdsAuthenticationUrl: "https://example.org/auth",
            });
        } finally {
            renameSpy.mockRestore();
        }
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);

        await flushPendingAuthenticationTokens();

        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: { accessToken: "new-token", opdsAuthenticationUrl: "https://example.org/auth" },
        });
    });

    it("cleans up remnants from a failed OPDS wipe after new credentials are saved", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const backupFilePath = `${legacyFilePath}.backup`;
        const corruptFilePath = `${safeStorageFilePath}.123.corrupt`;
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        fs.writeFileSync(legacyFilePath, "legacy");
        fs.writeFileSync(backupFilePath, "backup");
        fs.writeFileSync(corruptFilePath, "corrupt");
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "old-token", opdsAuthenticationUrl: "https://example.org/auth" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            flushPendingAuthenticationTokens,
            httpSetAuthenticationToken,
            wipeAuthenticationTokenStorage,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();
        const rmSpy = jest.spyOn(fs.promises, "rm").mockRejectedValueOnce(new Error("remove failed"));
        try {
            await expect(wipeAuthenticationTokenStorage()).rejects.toThrow("remove failed");
        } finally {
            rmSpy.mockRestore();
        }
        await httpSetAuthenticationToken({
            accessToken: "new-token",
            opdsAuthenticationUrl: "https://example.org/auth",
        });
        await flushPendingAuthenticationTokens();

        expect(fs.existsSync(backupFilePath)).toBe(false);
        expect(fs.existsSync(corruptFilePath)).toBe(false);
        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: { accessToken: "new-token", opdsAuthenticationUrl: "https://example.org/auth" },
        });
    });

    it("does not capture a pre-wipe fetchLocal when cookie jar persistence recovers during cleanCookieJar", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret; Path=/", "https://a.example.org/");
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify(jar.serializeSync())}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        mockFetchCookieOnCreate = undefined;
        jest.doMock("fetch-cookie", () => {
            const actualModule = jest.requireActual("fetch-cookie") as {
                default?: (fetchImpl: unknown, jar: CookieJar, ignoreError?: boolean) => unknown;
            };
            const actualFetchCookie = (actualModule.default ?? actualModule) as
                (fetchImpl: unknown, jar: CookieJar, ignoreError?: boolean) => unknown;
            return {
                __esModule: true,
                default: (fetchImpl: unknown, jar: CookieJar, ignoreError?: boolean) => {
                    const wrapped = actualFetchCookie(fetchImpl, jar, ignoreError);
                    const callback = mockFetchCookieOnCreate;
                    mockFetchCookieOnCreate = undefined;
                    callback?.();
                    return wrapped;
                },
            };
        });
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, cleanCookieJar, fetchCookieJarPersistence, fetchWithCookie } =
            await import("readium-desktop/main/network/fetch");
        mockNodeFetchResponse = {
            status: 200,
            url: "https://a.example.org/",
            headers: {
                raw: () => ({ "set-cookie": ["fresh=1; Path=/"] }),
            },
        };

        mockDecryptUnavailable = true;
        await absorbDBToJson();
        mockDecryptUnavailable = false;

        let cleanPromise: Promise<void> | undefined;
        mockFetchCookieOnCreate = () => {
            cleanPromise = cleanCookieJar();
        };
        await fetchCookieJarPersistence();
        await cleanPromise;

        await fetchWithCookie("https://a.example.org/");
        await fetchCookieJarPersistence();

        const { readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_COOKIEJAR");
        expect(persisted.status).toBe("ok");
        const restoredJar = CookieJar.deserializeSync(persisted.status === "ok" ? persisted.data : "{}");
        const cookies = await restoredJar.getCookies("https://a.example.org/");
        expect(cookies.map((cookie) => cookie.key)).toEqual(["fresh"]);
    });

    it("applies OPDS credentials saved while a wipe is in flight", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "old-token", opdsAuthenticationUrl: "https://example.org/auth" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const {
            absorbDBToJson,
            getAuthenticationToken,
            httpSetAuthenticationToken,
            wipeAuthenticationTokenStorage,
        } = await import("readium-desktop/main/network/http");

        await absorbDBToJson();

        const originalRm = fs.promises.rm.bind(fs.promises);
        let releaseRemove!: () => void;
        const removeGate = new Promise<void>((resolve) => {
            releaseRemove = resolve;
        });
        let removeStarted!: () => void;
        const removeStartedPromise = new Promise<void>((resolve) => {
            removeStarted = resolve;
        });
        const removeSpy = jest.spyOn(fs.promises, "rm").mockImplementation(async (filePath, options) => {
            if (filePath === legacyFilePath) {
                removeStarted();
                await removeGate;
            }
            return originalRm(filePath, options);
        });
        try {
            const wipePromise = wipeAuthenticationTokenStorage();
            await removeStartedPromise;
            const setPromise = httpSetAuthenticationToken({
                accessToken: "new-token",
                opdsAuthenticationUrl: "https://example.org/auth",
            });
            releaseRemove();
            await wipePromise;
            await setPromise;
        } finally {
            releaseRemove();
            removeSpy.mockRestore();
        }

        await expect(getAuthenticationToken(new URL("https://example.org/"))).resolves.toMatchObject({
            accessToken: "new-token",
        });
        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyA]: { accessToken: "new-token", opdsAuthenticationUrl: "https://example.org/auth" },
        });
    });

    it("retains a pending OPDS token deletion across restart while storage stays unreadable", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("a.example.org").toString("base64")}`;
        const keyB = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("b.example.org").toString("base64")}`;
        const storageData = JSON.stringify({
            [keyA]: { accessToken: "token-a", opdsAuthenticationUrl: "https://a.example.org/auth" },
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
        fs.writeFileSync(safeStorageFilePath, `safe:${storageData}`);

        const loadHttp = async () => {
            jest.resetModules();
            const diMock = mockPath(legacyFilePath);
            jest.doMock("../../../src/main/di", () => diMock);
            jest.doMock("readium-desktop/main/di", () => diMock);
            jest.doMock("readium-desktop/main/network/fetch", () => ({
                fetchWithCookie: jest.fn(),
            }));
            return import("readium-desktop/main/network/http");
        };

        mockDecryptUnavailable = true;
        const first = await loadHttp();
        await expect(first.deleteAuthenticationToken("a.example.org")).rejects.toThrow("unreadable");

        mockDecryptUnavailable = false;
        const restarted = await loadHttp();
        await restarted.absorbDBToJson();

        const persisted = fs.readFileSync(safeStorageFilePath, "utf8");
        expect(JSON.parse(persisted.replace(/^safe:/, ""))).toEqual({
            [keyB]: { accessToken: "token-b", opdsAuthenticationUrl: "https://b.example.org/auth" },
        });
        await expect(restarted.getAuthenticationToken(new URL("https://a.example.org/"))).resolves.toBeUndefined();
        await expect(restarted.getAuthenticationToken(new URL("https://b.example.org/"))).resolves.toMatchObject({
            accessToken: "token-b",
        });
        expect(fs.readdirSync(tempDir).filter((name) => name.includes(".pending"))).toHaveLength(0);
    });

    it("retains a pending cookie deletion across restart while storage stays unreadable", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret-a; Path=/", "https://a.example.org/");
        await jar.setCookie("session=secret-b; Path=/", "https://b.example.org/");
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify(jar.serializeSync())}`);

        const loadFetch = async () => {
            jest.resetModules();
            jest.dontMock("readium-desktop/main/network/fetch");
            jest.dontMock("../../../src/main/network/fetch");
            const diMock = mockPath(legacyFilePath);
            jest.doMock("../../../src/main/di", () => diMock);
            jest.doMock("readium-desktop/main/di", () => diMock);
            return import("readium-desktop/main/network/fetch");
        };

        mockDecryptUnavailable = true;
        const first = await loadFetch();
        await first.absorbDBToJson();
        await expect(first.removeCookiesFromHost("a.example.org")).rejects.toThrow("unreadable");

        mockDecryptUnavailable = false;
        const restarted = await loadFetch();
        await restarted.absorbDBToJson();

        const { readPersistFile } = await import("readium-desktop/main/fs/persistCrypto");
        const persisted = await readPersistFile(legacyFilePath, "CONFIGREPOSITORY_COOKIEJAR");
        expect(persisted.status).toBe("ok");
        const restoredJar = CookieJar.deserializeSync(persisted.status === "ok" ? persisted.data : "{}");
        await expect(restoredJar.getCookies("https://a.example.org/")).resolves.toHaveLength(0);
        await expect(restoredJar.getCookies("https://b.example.org/")).resolves.toHaveLength(1);
        expect(fs.readdirSync(tempDir).filter((name) => name.includes(".pending"))).toHaveLength(0);
    });

    it("bounds shutdown cookie jar flush to the remaining read deadline when a read is in flight", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret; Path=/", "https://a.example.org/");
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify(jar.serializeSync())}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, fetchCookieJarPersistence } = await import("readium-desktop/main/network/fetch");

        let releaseDecrypt!: () => void;
        mockDecryptGate = new Promise<void>((resolve) => {
            releaseDecrypt = resolve;
        });
        let decryptStarted!: () => void;
        const decryptStartedPromise = new Promise<void>((resolve) => {
            decryptStarted = resolve;
        });
        mockDecryptStarted = decryptStarted;
        const absorbPromise = absorbDBToJson();
        await decryptStartedPromise;

        const startedAt = Date.now();
        await expect(fetchCookieJarPersistence(Date.now() + 50)).resolves.toBeUndefined();
        expect(Date.now() - startedAt).toBeLessThan(1000);

        releaseDecrypt();
        await absorbPromise;
    });

    it("bounds shutdown OPDS token flush to the remaining read deadline when a read is in flight", async () => {
        const legacyFilePath = path.join(tempDir, "opds_auth.json");
        const safeStorageFilePath = path.join(tempDir, "opds_auth.safe.json");
        const keyA = `CONFIGREPOSITORY_OPDS_AUTHENTICATION_TOKEN.${Buffer.from("example.org").toString("base64")}`;
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify({
            [keyA]: { accessToken: "token", opdsAuthenticationUrl: "https://example.org/auth" },
        })}`);

        jest.resetModules();
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        jest.doMock("readium-desktop/main/network/fetch", () => ({
            fetchWithCookie: jest.fn(),
        }));
        const { absorbDBToJson, flushPendingAuthenticationTokens } = await import("readium-desktop/main/network/http");

        let releaseDecrypt!: () => void;
        mockDecryptGate = new Promise<void>((resolve) => {
            releaseDecrypt = resolve;
        });
        let decryptStarted!: () => void;
        const decryptStartedPromise = new Promise<void>((resolve) => {
            decryptStarted = resolve;
        });
        mockDecryptStarted = decryptStarted;
        const absorbPromise = absorbDBToJson();
        await decryptStartedPromise;

        const startedAt = Date.now();
        await expect(flushPendingAuthenticationTokens(Date.now() + 50)).resolves.toBeUndefined();
        expect(Date.now() - startedAt).toBeLessThan(1000);

        releaseDecrypt();
        await absorbPromise;
    });

    it("does not reject non-wipe callers when a cookie jar wipe fails", async () => {
        const legacyFilePath = path.join(tempDir, "cookie_jar.json");
        const safeStorageFilePath = path.join(tempDir, "cookie_jar.safe.json");
        const jar = new CookieJar();
        await jar.setCookie("session=secret; Path=/", "https://a.example.org/");
        fs.writeFileSync(safeStorageFilePath, `safe:${JSON.stringify(jar.serializeSync())}`);

        jest.resetModules();
        jest.dontMock("readium-desktop/main/network/fetch");
        jest.dontMock("../../../src/main/network/fetch");
        const diMock = mockPath(legacyFilePath);
        jest.doMock("../../../src/main/di", () => diMock);
        jest.doMock("readium-desktop/main/di", () => diMock);
        const { absorbDBToJson, cleanCookieJar, fetchWithCookie } =
            await import("readium-desktop/main/network/fetch");
        mockNodeFetchResponse = {
            status: 200,
            url: "https://a.example.org/",
            headers: {
                raw: (): Record<string, never> => ({}),
            },
        };

        await absorbDBToJson();

        const originalRm = fs.promises.rm.bind(fs.promises);
        let releaseRemove!: () => void;
        const removeGate = new Promise<void>((resolve) => {
            releaseRemove = resolve;
        });
        let removeStarted!: () => void;
        const removeStartedPromise = new Promise<void>((resolve) => {
            removeStarted = resolve;
        });
        let failRemove = true;
        const removeSpy = jest.spyOn(fs.promises, "rm").mockImplementation(async (filePath, options) => {
            if (failRemove && filePath === legacyFilePath) {
                removeStarted();
                await removeGate;
                failRemove = false;
                throw new Error("remove failed");
            }
            return originalRm(filePath, options);
        });
        try {
            const cleanPromise = cleanCookieJar();
            await removeStartedPromise;
            const fetchPromise = fetchWithCookie("https://a.example.org/");
            releaseRemove();
            await expect(cleanPromise).rejects.toThrow("remove failed");
            await expect(fetchPromise).resolves.toBeDefined();
        } finally {
            releaseRemove();
            removeSpy.mockRestore();
        }
    });
});
