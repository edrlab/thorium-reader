import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

let mockEncryptionAvailable = true;
let mockEncryptReject = false;
let mockShouldReEncrypt = false;
let mockEncryptCount = 0;

jest.mock("electron", () => ({
    safeStorage: {
        isAsyncEncryptionAvailable: async () => mockEncryptionAvailable,
        encryptStringAsync: async (plainText: string) => {
            mockEncryptCount++;
            if (mockEncryptReject) {
                throw new Error("encryption failed");
            }
            return Buffer.from(`safe:${plainText}`, "utf8");
        },
        decryptStringAsync: async (encrypted: Buffer) => {
            if (encrypted.length === 0) {
                return { result: "", shouldReEncrypt: false };
            }
            const value = encrypted.toString("utf8");
            if (!value.startsWith("safe:")) {
                throw new Error("invalid encrypted payload");
            }
            return { result: value.slice("safe:".length), shouldReEncrypt: mockShouldReEncrypt };
        },
    },
}));

import {
    encryptPersistLegacy,
    getSafeStorageFilePath,
    readPersistFile,
    removePersistFile,
    writePersistFile,
} from "readium-desktop/main/fs/persistCrypto";

describe("Safe Storage persistence", () => {
    const prefix = "CONFIGREPOSITORY_TEST";
    let tempDir: string;
    let legacyFilePath: string;

    beforeEach(() => {
        mockEncryptionAvailable = true;
        mockEncryptReject = false;
        mockShouldReEncrypt = false;
        mockEncryptCount = 0;
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-persist-crypto-"));
        legacyFilePath = path.join(tempDir, "secrets.json");
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it("derives a new filename with the same prefix and a different suffix", () => {
        expect(getSafeStorageFilePath(legacyFilePath)).toBe(path.join(tempDir, "secrets.safe.json"));
    });

    it("writes encrypted data to the safe storage file without touching the legacy file", async () => {
        await writePersistFile(legacyFilePath, prefix, "plain-text");

        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:plain-text");
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: "plain-text" });
    });

    it("writes files atomically with owner-only permissions", async () => {
        await writePersistFile(legacyFilePath, prefix, "plain-text");

        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        expect(fs.readdirSync(tempDir)).toEqual(["secrets.safe.json"]);
        if (process.platform !== "win32") {
            expect(fs.statSync(safeStorageFilePath).mode & 0o777).toBe(0o600);
        }
    });

    it("keeps the previous safe storage file intact when atomic replacement fails", async () => {
        await writePersistFile(legacyFilePath, prefix, "old-value");
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("rename failed"));
        try {
            await expect(writePersistFile(legacyFilePath, prefix, "new-value")).rejects.toThrow("rename failed");
        } finally {
            renameSpy.mockRestore();
        }

        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:old-value");
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: "old-value" });
        expect(fs.readdirSync(tempDir)).toEqual(["secrets.safe.json"]);
    });

    it("reports a missing vault when no persistence file exists", async () => {
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
    });

    it("migrates legacy data to safe storage while leaving the legacy file intact", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-plain-text", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: "legacy-plain-text" });

        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:legacy-plain-text");
    });

    it("re-encrypts the safe storage file when the key has been rotated", async () => {
        await writePersistFile(legacyFilePath, prefix, "rotated-value");
        mockShouldReEncrypt = true;
        mockEncryptCount = 0;

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: "rotated-value" });
        expect(mockEncryptCount).toBe(1);
        expect(fs.readFileSync(getSafeStorageFilePath(legacyFilePath), "utf8")).toBe("safe:rotated-value");
    });

    it("prefers the safe storage file over the legacy file", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        await writePersistFile(legacyFilePath, prefix, "current-value");

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: "current-value" });
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
    });

    it("does not fall back to stale legacy data when the safe storage file is unreadable", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "corrupted");

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("corrupted");
    });

    it("does not fall back to stale legacy data when Safe Storage is unavailable", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:value");
        mockEncryptionAvailable = false;

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:value");
    });

    it("rejects an empty safe storage file as invalid", async () => {
        fs.writeFileSync(getSafeStorageFilePath(legacyFilePath), Buffer.alloc(0));

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        expect(fs.statSync(getSafeStorageFilePath(legacyFilePath)).size).toBe(0);
    });

    it("falls back to legacy encryption when Safe Storage is unavailable", async () => {
        mockEncryptionAvailable = false;

        await writePersistFile(legacyFilePath, prefix, "plain-text");

        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.readFileSync(legacyFilePath)).not.toEqual(Buffer.from("plain-text"));
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: "plain-text" });
    });

    it("reads and does not migrate legacy data when Safe Storage is unavailable", async () => {
        mockEncryptionAvailable = false;
        const legacyEncrypted = encryptPersistLegacy("legacy-plain-text", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: "legacy-plain-text" });
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
    });

    it("does not fall back to legacy encryption while a safe storage file exists", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        await writePersistFile(legacyFilePath, prefix, "current-value");
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        mockEncryptReject = true;

        await expect(
            writePersistFile(legacyFilePath, prefix, "updated-value", { removeLegacy: true }),
        ).rejects.toThrow("encryptPersistSafe failed for existing");

        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:current-value");
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: "current-value" });
    });

    it("removes the legacy file when writePersistFile is called with removeLegacy", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);

        await writePersistFile(legacyFilePath, prefix, "updated-value", { removeLegacy: true });

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.readFileSync(getSafeStorageFilePath(legacyFilePath), "utf8")).toBe("safe:updated-value");
    });

    it("keeps the updated legacy file when removeLegacy is requested while Safe Storage is unavailable", async () => {
        mockEncryptionAvailable = false;
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);

        await writePersistFile(legacyFilePath, prefix, "updated-value", { removeLegacy: true });

        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: "updated-value" });
    });

    it("preserves the legacy file if atomic write fails when removeLegacy is requested", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("rename failed"));
        try {
            await expect(
                writePersistFile(legacyFilePath, prefix, "updated-value", { removeLegacy: true }),
            ).rejects.toThrow("rename failed");
        } finally {
            renameSpy.mockRestore();
        }

        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
    });

    it("removes both safe storage and legacy files with removePersistFile", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        await writePersistFile(legacyFilePath, prefix, "current-value");

        await removePersistFile(legacyFilePath);

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
    });
});
