import { jest } from "@jest/globals";

jest.mock("electron", () => ({
    safeStorage: {
        isAsyncEncryptionAvailable: async () => true,
        encryptStringAsync: async (plainText: string) => Buffer.from(plainText, "utf8"),
        decryptStringAsync: async (encrypted: Buffer) => ({ result: encrypted.toString("utf8"), shouldReEncrypt: false }),
    },
}));
jest.mock("../../../src/main/di", () => ({}));
jest.mock("readium-desktop/main/network/fetch", () => ({
    fetchWithCookie: jest.fn(() => { throw new Error("Profile checks must bypass session cookies"); }),
}));
jest.mock("readium-desktop/main/network/proxy-agent", () => ({
    ProxyAgent: jest.requireActual<typeof import("node:http")>("node:http").Agent,
}));

// Keep the real HTTP adapter and node-fetch for tests with a local publisher.
export function getProfileHttp() {
    return jest.requireActual<typeof import("readium-desktop/main/network/http")>("readium-desktop/main/network/http").httpGet;
}
