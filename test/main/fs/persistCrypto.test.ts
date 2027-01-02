import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

let mockEncryptionAvailable = true;
let mockEncryptionAvailableError: Error | undefined;
let mockEncryptionPending = false;
let mockEncryptionPendingResolvers: Array<() => void> = [];
let mockEncryptionAvailableCalls = 0;
let mockStorageBackend: "gnome_libsecret" | "basic_text" = "gnome_libsecret";
let mockEncryptReject = false;
let mockEncryptEmpty = false;
let mockEncryptPending = false;
let mockEncryptPendingResolvers: Array<() => void> = [];
let mockDecryptError: Error | undefined;
let mockDecryptErrorOnce: Error | undefined;
let mockDecryptPending = false;
let mockDecryptPendingStarted: (() => void) | undefined;
let mockEncryptPrefix = "safe:";
let mockDecryptPrefix = "safe:";
let mockDecryptFailValue: string | undefined;
let mockShouldReEncrypt = false;
let mockEncryptCount = 0;
let mockDecryptCount = 0;

jest.mock("electron", () => ({
    safeStorage: {
        isAsyncEncryptionAvailable: async () => {
            mockEncryptionAvailableCalls++;
            if (mockEncryptionAvailableError) {
                throw mockEncryptionAvailableError;
            }
            if (mockEncryptionPending) {
                return new Promise<boolean>((resolve) => {
                    mockEncryptionPendingResolvers.push(() => resolve(mockEncryptionAvailable));
                });
            }
            return mockEncryptionAvailable;
        },
        getSelectedStorageBackend: () => mockStorageBackend,
        encryptStringAsync: async (plainText: string) => {
            mockEncryptCount++;
            if (mockEncryptPending) {
                return new Promise<Buffer>((resolve) => {
                    mockEncryptPendingResolvers.push(() => resolve(Buffer.from(`${mockEncryptPrefix}${plainText}`, "utf8")));
                });
            }
            if (mockEncryptReject) {
                throw new Error("Error while encrypting the text provided to safeStorage.encryptStringAsync.");
            }
            if (mockEncryptEmpty) {
                return Buffer.alloc(0);
            }
            return Buffer.from(`${mockEncryptPrefix}${plainText}`, "utf8");
        },
        decryptStringAsync: async (encrypted: Buffer) => {
            mockDecryptCount++;
            if (mockDecryptErrorOnce) {
                const error = mockDecryptErrorOnce;
                mockDecryptErrorOnce = undefined;
                throw error;
            }
            if (mockDecryptPending) {
                mockDecryptPendingStarted?.();
                return new Promise<{ result: string; shouldReEncrypt: boolean }>(() => undefined);
            }
            if (mockDecryptError) {
                throw mockDecryptError;
            }
            if (encrypted.length === 0) {
                return { result: "", shouldReEncrypt: false };
            }
            const value = encrypted.toString("utf8");
            if (!value.startsWith(mockDecryptPrefix) || value === mockDecryptFailValue) {
                throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.");
            }
            return { result: value.slice(mockDecryptPrefix.length), shouldReEncrypt: mockShouldReEncrypt };
        },
    },
}));

import {
    cleanupPersistFileRemnants,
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

    const jsonValue = (value: string) => JSON.stringify({ value });

    const encryptLegacyWithPadding = (plainText: string, paddingLength: number, uniformPadding: boolean): Buffer => {
        const keyHash = crypto.createHash("sha256").update(legacyFilePath).digest("hex").toUpperCase();
        const key = Buffer.from(keyHash, "hex");
        const iv = Buffer.alloc(16, 7);
        const content = Buffer.from(prefix + plainText, "utf8");
        const padding = Buffer.alloc(paddingLength, uniformPadding ? paddingLength : 0);
        padding[padding.length - 1] = paddingLength;
        const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
        cipher.setAutoPadding(false);
        return Buffer.concat([iv, cipher.update(Buffer.concat([content, padding])), cipher.final()]);
    };

    beforeEach(() => {
        mockEncryptionAvailable = true;
        mockEncryptionAvailableError = undefined;
        mockEncryptionPending = false;
        mockEncryptionPendingResolvers = [];
        mockEncryptionAvailableCalls = 0;
        mockStorageBackend = "gnome_libsecret";
        mockEncryptReject = false;
        mockEncryptEmpty = false;
        mockEncryptPending = false;
        mockEncryptPendingResolvers = [];
        mockDecryptError = undefined;
        mockDecryptErrorOnce = undefined;
        mockDecryptPending = false;
        mockDecryptPendingStarted = undefined;
        mockEncryptPrefix = "safe:";
        mockDecryptPrefix = "safe:";
        mockDecryptFailValue = undefined;
        mockShouldReEncrypt = false;
        mockEncryptCount = 0;
        mockDecryptCount = 0;
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-persist-crypto-"));
        legacyFilePath = path.join(tempDir, "secrets.json");
    });

    afterEach(async () => {
        for (const resolvePending of mockEncryptionPendingResolvers) {
            resolvePending();
        }
        mockEncryptionPendingResolvers = [];
        await Promise.resolve();
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it("derives a new filename with the same prefix and a different suffix", () => {
        expect(getSafeStorageFilePath(legacyFilePath)).toBe(path.join(tempDir, "secrets.safe.json"));
    });

    it("writes encrypted data to the safe storage file without creating a legacy file", async () => {
        const data = jsonValue("plain-text");
        await writePersistFile(legacyFilePath, prefix, data);

        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${data}`);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data });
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
        const oldData = jsonValue("old-value");
        await writePersistFile(legacyFilePath, prefix, oldData);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("rename failed"));
        try {
            await expect(writePersistFile(legacyFilePath, prefix, jsonValue("new-value"))).rejects.toThrow("rename failed");
        } finally {
            renameSpy.mockRestore();
        }

        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${oldData}`);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: oldData });
        expect(fs.readdirSync(tempDir)).toEqual(["secrets.safe.json"]);
    });

    it("retries transient rename failures when writing atomically", async () => {
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(
            Object.assign(new Error("resource busy"), { code: "EBUSY" }),
        );
        try {
            await writePersistFile(legacyFilePath, prefix, "retried-value");
        } finally {
            renameSpy.mockRestore();
        }

        expect(fs.readFileSync(getSafeStorageFilePath(legacyFilePath), "utf8")).toBe("safe:retried-value");
        expect(fs.readdirSync(tempDir)).toEqual(["secrets.safe.json"]);
    });

    it("keeps removal queued behind a write retrying a transient rename", async () => {
        let renameAttempts = 0;
        const originalRename = fs.promises.rename.bind(fs.promises);
        const renameSpy = jest.spyOn(fs.promises, "rename").mockImplementation(async (oldPath, newPath) => {
            if (newPath === getSafeStorageFilePath(legacyFilePath) && renameAttempts++ === 0) {
                throw Object.assign(new Error("resource busy"), { code: "EBUSY" });
            }
            return originalRename(oldPath, newPath);
        });
        try {
            const writePromise = writePersistFile(legacyFilePath, prefix, "retried-value");
            const removePromise = removePersistFile(legacyFilePath);
            await writePromise;
            await removePromise;
        } finally {
            renameSpy.mockRestore();
        }

        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
    });

    it("does not let an in-flight migration overwrite a queued save", async () => {
        const legacyData = jsonValue("legacy-plain-text");
        const legacyEncrypted = encryptPersistLegacy(legacyData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const originalReadFile = fs.promises.readFile.bind(fs.promises);
        let releaseRead!: () => void;
        const readGate = new Promise<void>((resolve) => {
            releaseRead = resolve;
        });
        let legacyReadStarted!: () => void;
        const legacyReadStartedPromise = new Promise<void>((resolve) => {
            legacyReadStarted = resolve;
        });
        const readFileSpy = jest.spyOn(fs.promises, "readFile").mockImplementation(async (filePath, ...args) => {
            if (filePath === legacyFilePath) {
                legacyReadStarted();
                await readGate;
            }
            return originalReadFile(filePath, ...args);
        });
        try {
            const readPromise = readPersistFile(legacyFilePath, prefix);
            await legacyReadStartedPromise;
            const writePromise = writePersistFile(legacyFilePath, prefix, jsonValue("new-value"));
            releaseRead();
            await expect(readPromise).resolves.toEqual({ status: "ok", data: legacyData });
            await writePromise;
        } finally {
            readFileSpy.mockRestore();
        }

        expect(fs.readFileSync(getSafeStorageFilePath(legacyFilePath), "utf8")).toBe(`safe:${jsonValue("new-value")}`);
    });

    it("does not recreate the safe file when removal races an in-flight write", async () => {
        const originalWriteFile = fs.promises.writeFile.bind(fs.promises);
        let releaseWrite!: () => void;
        const writeGate = new Promise<void>((resolve) => {
            releaseWrite = resolve;
        });
        let writeStarted!: () => void;
        const writeStartedPromise = new Promise<void>((resolve) => {
            writeStarted = resolve;
        });
        const writeFileSpy = jest.spyOn(fs.promises, "writeFile").mockImplementation(async (filePath, ...args) => {
            if (typeof filePath === "string" && filePath.endsWith(".tmp")) {
                writeStarted();
                await writeGate;
            }
            return originalWriteFile(filePath, ...args);
        });
        try {
            const writePromise = writePersistFile(legacyFilePath, prefix, "new-value");
            await writeStartedPromise;
            const removePromise = removePersistFile(legacyFilePath);
            releaseWrite();
            await writePromise;
            await removePromise;
        } finally {
            writeFileSpy.mockRestore();
        }

        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
    });

    it("reports a missing vault when no persistence file exists", async () => {
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
    });

    it("migrates legacy data to safe storage and keeps the legacy file for downgrade", async () => {
        const legacyData = jsonValue("legacy-plain-text");
        const legacyEncrypted = encryptPersistLegacy(legacyData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });

        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${legacyData}`);
    });

    it("keeps the legacy file usable after migration without letting downgrade writes override safe state", async () => {
        const legacyData = jsonValue("legacy-plain-text");
        const legacyEncrypted = encryptPersistLegacy(legacyData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);

        // An older Thorium version finds the migrated legacy file, reads it,
        // and rewrites it on startup with a fresh timestamp.
        const downgradedData = jsonValue("downgraded-value");
        const downgradedEncrypted = encryptPersistLegacy(downgradedData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, downgradedEncrypted);
        const future = new Date(Date.now() + 60_000);
        fs.utimesSync(legacyFilePath, future, future);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${legacyData}`);
        expect(fs.readFileSync(legacyFilePath)).toEqual(downgradedEncrypted);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
    });

    it("re-encrypts the safe storage file when the key has been rotated", async () => {
        const data = jsonValue("rotated-value");
        await writePersistFile(legacyFilePath, prefix, data);
        mockShouldReEncrypt = true;
        mockEncryptCount = 0;

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data });
        expect(mockEncryptCount).toBe(1);
        expect(fs.readFileSync(getSafeStorageFilePath(legacyFilePath), "utf8")).toBe(`safe:${data}`);
    });

    it("keeps the previous safe storage file when the re-encryption write fails", async () => {
        const data = jsonValue("rotated-value");
        await writePersistFile(legacyFilePath, prefix, data);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        mockShouldReEncrypt = true;
        mockEncryptCount = 0;
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(
            new Error("re-encryption write failed"),
        );
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({
                status: "ok",
                data,
            });
        } finally {
            renameSpy.mockRestore();
        }

        expect(mockEncryptCount).toBe(1);
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${data}`);
        expect(fs.readdirSync(tempDir)).toEqual(["secrets.safe.json"]);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data });
        expect(mockEncryptCount).toBe(2);
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${data}`);
    });

    it("keeps the previous safe storage file when re-encryption encryption fails", async () => {
        const data = jsonValue("rotated-value");
        await writePersistFile(legacyFilePath, prefix, data);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        mockShouldReEncrypt = true;
        mockEncryptReject = true;

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({
            status: "ok",
            data,
        });
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${data}`);
        expect(fs.readdirSync(tempDir)).toEqual(["secrets.safe.json"]);
    });

    it("quarantines an invalid safe storage payload without re-encrypting it", async () => {
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:not-json");
        mockShouldReEncrypt = true;
        mockEncryptCount = 0;

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
        expect(mockEncryptCount).toBe(0);
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.readdirSync(tempDir).some((name) => name.endsWith(".corrupt"))).toBe(true);
    });

    it("rejects an empty encrypted buffer from Safe Storage", async () => {
        mockEncryptEmpty = true;
        const legacyData = jsonValue("plain-text");

        await writePersistFile(legacyFilePath, prefix, legacyData);

        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        expect(fs.readFileSync(legacyFilePath)).not.toEqual(Buffer.from(legacyData));

        mockEncryptEmpty = false;
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
    });

    it("keeps legacy data available when the migration write fails", async () => {
        const legacyData = jsonValue("legacy-plain-text");
        const legacyEncrypted = encryptPersistLegacy(legacyData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(
            new Error("migration write failed"),
        );
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({
                status: "ok",
                data: legacyData,
            });
        } finally {
            renameSpy.mockRestore();
        }

        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.readdirSync(tempDir)).toEqual(["secrets.json"]);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
    });

    it("prefers the safe storage file over the legacy file and keeps the stale legacy file", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const currentData = jsonValue("current-value");
        await writePersistFile(legacyFilePath, prefix, currentData);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: currentData });
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
    });

    it("keeps the stale legacy file when a safe storage file exists and is readable", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const currentData = jsonValue("current-value");
        fs.writeFileSync(safeStorageFilePath, `safe:${currentData}`);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: currentData });
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
    });

    it("quarantines a corrupt safe storage file and backs up stale legacy data without promoting it", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "corrupted");

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.readFileSync(`${legacyFilePath}.backup`)).toEqual(legacyEncrypted);
        const quarantined = fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"));
        expect(quarantined).toHaveLength(1);
        expect(quarantined[0].startsWith("secrets.safe.json.")).toBe(true);
        expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("corrupted");
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });

        const freshData = jsonValue("fresh-value");
        await writePersistFile(legacyFilePath, prefix, freshData);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: freshData });
    });

    it("quarantines a corrupt safe storage file without legacy data and allows a fresh write", async () => {
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:");

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.readdirSync(tempDir).some((name) => name.endsWith(".corrupt"))).toBe(true);

        const freshData = jsonValue("fresh-value");
        await writePersistFile(legacyFilePath, prefix, freshData);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: freshData });
    });

    it("backs up a corrupt legacy file and allows a fresh write", async () => {
        fs.writeFileSync(legacyFilePath, Buffer.from("corrupted"));

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.readFileSync(`${legacyFilePath}.backup`, "utf8")).toBe("corrupted");
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);

        const freshData = jsonValue("fresh-value");
        await writePersistFile(legacyFilePath, prefix, freshData);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: freshData });
    });

    it("backs up a legacy file truncated at a block boundary and does not migrate it", async () => {
        const legacyData = jsonValue("legacy-plain-text");
        const legacyEncrypted = encryptPersistLegacy(legacyData, prefix, legacyFilePath);
        const truncated = legacyEncrypted.slice(0, legacyEncrypted.length - 16);
        fs.writeFileSync(legacyFilePath, truncated);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.readFileSync(`${legacyFilePath}.backup`)).toEqual(truncated);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);

        await writePersistFile(legacyFilePath, prefix, jsonValue("fresh-value"));
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({
            status: "ok",
            data: jsonValue("fresh-value"),
        });
    });

    it("backs up a legacy file with malformed PKCS#7 padding instead of migrating it", async () => {
        const legacyData = jsonValue("legacy-plain-text");
        const contentLength = Buffer.byteLength(prefix + legacyData);
        const basePaddingLength = (16 - (contentLength % 16)) % 16 || 16;
        const malformedPadding = [
            { paddingLength: basePaddingLength + 16, uniformPadding: true },
            { paddingLength: basePaddingLength, uniformPadding: false },
        ];
        for (const { paddingLength, uniformPadding } of malformedPadding) {
            const legacyEncrypted = encryptLegacyWithPadding(legacyData, paddingLength, uniformPadding);
            fs.writeFileSync(legacyFilePath, legacyEncrypted);

            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
            expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
            expect(fs.existsSync(legacyFilePath)).toBe(false);
            expect(fs.readFileSync(`${legacyFilePath}.backup`)).toEqual(legacyEncrypted);
            expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
        }
    });

    it("does not quarantine a safe storage file when decryption fails with a temporary error code", async () => {
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:value");
        mockDecryptError = Object.assign(new Error("decryption failed"), { code: "EBUSY" });

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:value");
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("retries decryption after a successful Safe Storage probe", async () => {
        const data = jsonValue("value");
        await writePersistFile(legacyFilePath, prefix, data);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        mockDecryptErrorOnce = new Error(
            "Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.",
        );

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data });
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("does not quarantine a safe storage file when the keychain is temporarily unavailable", async () => {
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:value");
        mockDecryptError = new Error("User interaction is not allowed.");

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:value");
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("does not quarantine a safe storage file when the matching Linux keyring key is unavailable", async () => {
        const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
        Object.defineProperty(process, "platform", { value: "linux" });
        mockEncryptPrefix = "v10:";
        mockDecryptPrefix = "v10:";
        const legacyEncrypted = encryptPersistLegacy(jsonValue("legacy-value"), prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const safeEncrypted = Buffer.from("v11:safe-value", "utf8");
        fs.writeFileSync(safeStorageFilePath, safeEncrypted);
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        } finally {
            Object.defineProperty(process, "platform", platformDescriptor);
        }

        expect(fs.readFileSync(safeStorageFilePath)).toEqual(safeEncrypted);
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("backs up stale legacy data when a same-tag safe storage file is quarantined", async () => {
        const legacyEncrypted = encryptPersistLegacy(jsonValue("legacy-value"), prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:other-key-value");
        mockDecryptFailValue = "safe:other-key-value";

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.readFileSync(`${legacyFilePath}.backup`)).toEqual(legacyEncrypted);
        const quarantined = fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"));
        expect(quarantined).toHaveLength(1);
        expect(quarantined[0].startsWith("secrets.safe.json.")).toBe(true);
        expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("safe:other-key-value");
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
    });

    it("does not quarantine a safe storage file when macOS Keychain access is denied", async () => {
        const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
        Object.defineProperty(process, "platform", { value: "darwin" });
        mockDecryptError = new Error(
            "Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.",
        );
        const legacyEncrypted = encryptPersistLegacy(jsonValue("legacy-value"), prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:value");
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        } finally {
            Object.defineProperty(process, "platform", platformDescriptor);
        }

        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:value");
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("retries transient rename failures when quarantining a corrupt safe storage file", async () => {
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "corrupted");
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(
            Object.assign(new Error("resource busy"), { code: "EBUSY" }),
        );
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
        } finally {
            renameSpy.mockRestore();
        }

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        const quarantined = fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"));
        expect(quarantined).toHaveLength(1);
        expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("corrupted");
    });

    it("does not allow a fresh write when a corrupt file cannot be quarantined", async () => {
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "corrupted");
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValue(
            Object.assign(new Error("resource busy"), { code: "EBUSY" }),
        );
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        } finally {
            renameSpy.mockRestore();
        }
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("corrupted");
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("does not quarantine files when reading fails temporarily", async () => {
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:value");
        const readFileSpy = jest.spyOn(fs.promises, "readFile").mockRejectedValueOnce(
            Object.assign(new Error("resource busy"), { code: "EBUSY" }),
        );
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        } finally {
            readFileSpy.mockRestore();
        }
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:value");
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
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

    it("does not fall back to legacy data when decryptStringAsync reports temporary unavailability", async () => {
        const legacyEncrypted = encryptPersistLegacy(jsonValue("legacy-value"), prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:value");
        mockDecryptError = new Error(
            "safeStorage.decryptStringAsync is temporarily unavailable. Please try again.",
        );

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:value");
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("returns unreadable without falling back to legacy data when reading the safe storage file fails", async () => {
        const legacyEncrypted = encryptPersistLegacy(jsonValue("legacy-value"), prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "safe:value");
        const readFileSpy = jest.spyOn(fs.promises, "readFile").mockRejectedValueOnce(
            Object.assign(new Error("permission denied"), { code: "EACCES" }),
        );
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        } finally {
            readFileSpy.mockRestore();
        }

        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:value");
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("returns unreadable when reading the legacy file fails with a non-ENOENT error", async () => {
        const legacyEncrypted = encryptPersistLegacy(jsonValue("legacy-value"), prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const readFileSpy = jest.spyOn(fs.promises, "readFile");
        readFileSpy.mockRejectedValueOnce(Object.assign(new Error("missing"), { code: "ENOENT" }));
        readFileSpy.mockRejectedValueOnce(Object.assign(new Error("permission denied"), { code: "EACCES" }));
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        } finally {
            readFileSpy.mockRestore();
        }

        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("quarantines an empty safe storage file instead of treating it as missing", async () => {
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, Buffer.alloc(0));

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(1);

        const freshData = jsonValue("fresh-value");
        await writePersistFile(legacyFilePath, prefix, freshData);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: freshData });
    });

    it("treats an empty legacy file as missing and allows a fresh write", async () => {
        fs.writeFileSync(legacyFilePath, Buffer.alloc(0));

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });

        const freshData = jsonValue("fresh-value");
        await writePersistFile(legacyFilePath, prefix, freshData);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: freshData });
    });

    it("migrates legacy data when the safe storage file is empty", async () => {
        const legacyData = jsonValue("legacy-plain-text");
        const legacyEncrypted = encryptPersistLegacy(legacyData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, Buffer.alloc(0));

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });

        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${legacyData}`);
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(1);
    });

    it("writes legacy fallback when an empty safe storage file exists and Safe Storage is unavailable", async () => {
        mockEncryptionAvailable = false;
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, Buffer.alloc(0));
        const data = jsonValue("plain-text");

        await expect(writePersistFile(legacyFilePath, prefix, data)).resolves.toBe("legacy");

        expect(fs.existsSync(legacyFilePath)).toBe(true);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data });
    });

    it("falls back to legacy encryption when Safe Storage is unavailable", async () => {
        mockEncryptionAvailable = false;
        const legacyData = jsonValue("plain-text");

        await writePersistFile(legacyFilePath, prefix, legacyData);

        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        expect(fs.readFileSync(legacyFilePath)).not.toEqual(Buffer.from(legacyData));
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
    });

    it("preserves the live legacy file when cleaning up after a fallback write", async () => {
        mockEncryptionAvailable = false;
        const legacyData = jsonValue("legacy-live");
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(`${legacyFilePath}.backup`, "old-backup");
        fs.writeFileSync(`${safeStorageFilePath}.123.corrupt`, "old-corrupt");

        const writeResult = await writePersistFile(legacyFilePath, prefix, legacyData);
        expect(writeResult).toBe("legacy");
        await cleanupPersistFileRemnants(legacyFilePath, writeResult === "legacy");

        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
        expect(fs.existsSync(`${safeStorageFilePath}.123.corrupt`)).toBe(false);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
    });

    it("removes legacy remnants when cleaning up outside a fallback write", async () => {
        mockEncryptionAvailable = false;
        await writePersistFile(legacyFilePath, prefix, jsonValue("legacy-live"));
        fs.writeFileSync(`${legacyFilePath}.backup`, "old-backup");

        await cleanupPersistFileRemnants(legacyFilePath);

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
    });

    it("falls back to legacy encryption when encryptStringAsync rejects", async () => {
        const legacyData = jsonValue("plain-text");
        mockEncryptReject = true;

        await writePersistFile(legacyFilePath, prefix, legacyData);

        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        expect(fs.readFileSync(legacyFilePath)).not.toEqual(Buffer.from(legacyData));
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
    });

    it("falls back to legacy encryption when isAsyncEncryptionAvailable rejects", async () => {
        const legacyData = jsonValue("plain-text");
        mockEncryptionAvailableError = new Error("keychain initialization failed");

        await writePersistFile(legacyFilePath, prefix, legacyData);

        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        expect(fs.readFileSync(legacyFilePath)).not.toEqual(Buffer.from(legacyData));
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
    });

    it("clears the availability timeout after a normal availability check", async () => {
        jest.useFakeTimers();
        try {
            await writePersistFile(legacyFilePath, prefix, "plain-text");
            expect(jest.getTimerCount()).toBe(0);
        } finally {
            jest.useRealTimers();
        }
    });

    it("falls back to legacy encryption when the availability check stays pending", async () => {
        jest.useFakeTimers();
        try {
            const legacyData = jsonValue("plain-text");
            mockEncryptionPending = true;

            const writePromise = writePersistFile(legacyFilePath, prefix, legacyData);
            await jest.advanceTimersByTimeAsync(60_000);
            await expect(writePromise).resolves.toBe("legacy");

            expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
            expect(fs.readFileSync(legacyFilePath)).not.toEqual(Buffer.from(legacyData));
        } finally {
            jest.useRealTimers();
        }
    });

    it("shares one availability deadline across sequential calls", async () => {
        jest.useFakeTimers();
        try {
            mockEncryptionPending = true;
            const firstWrite = writePersistFile(legacyFilePath, prefix, jsonValue("first-value"));
            await jest.advanceTimersByTimeAsync(60_000);
            await expect(firstWrite).resolves.toBe("legacy");

            await expect(
                writePersistFile(legacyFilePath, prefix, jsonValue("second-value")),
            ).resolves.toBe("legacy");

            expect(mockEncryptionAvailableCalls).toBe(1);
            expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({
                status: "ok",
                data: jsonValue("second-value"),
            });
        } finally {
            jest.useRealTimers();
        }
    });

    it("retries the availability check after a timeout cooldown", async () => {
        jest.useFakeTimers();
        try {
            mockEncryptionPending = true;
            const firstWrite = writePersistFile(legacyFilePath, prefix, jsonValue("first-value"));
            await jest.advanceTimersByTimeAsync(60_000);
            await expect(firstWrite).resolves.toBe("legacy");
            expect(mockEncryptionAvailableCalls).toBe(1);

            mockEncryptionPending = false;
            await jest.advanceTimersByTimeAsync(5_000);
            await writePersistFile(legacyFilePath, prefix, jsonValue("second-value"));

            expect(mockEncryptionAvailableCalls).toBe(2);
            expect(fs.readFileSync(getSafeStorageFilePath(legacyFilePath), "utf8")).toBe(
                `safe:${jsonValue("second-value")}`,
            );
            expect(fs.existsSync(legacyFilePath)).toBe(true);
        } finally {
            jest.useRealTimers();
        }
    });

    it("falls back to legacy encryption when encryptStringAsync stays pending", async () => {
        jest.useFakeTimers();
        try {
            mockEncryptPending = true;
            const legacyData = jsonValue("plain-text");
            const writePromise = writePersistFile(legacyFilePath, prefix, legacyData);
            await jest.advanceTimersByTimeAsync(60_000);
            await expect(writePromise).resolves.toBe("legacy");

            expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
            expect(fs.readFileSync(legacyFilePath)).not.toEqual(Buffer.from(legacyData));
        } finally {
            jest.useRealTimers();
        }
    });

    it("falls back to legacy encryption before the shutdown budget expires", async () => {
        jest.useFakeTimers();
        try {
            mockEncryptPending = true;
            const legacyData = jsonValue("plain-text");
            const writePromise = writePersistFile(legacyFilePath, prefix, legacyData);
            await jest.advanceTimersByTimeAsync(45_000);
            await expect(writePromise).resolves.toBe("legacy");

            expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
            expect(fs.readFileSync(legacyFilePath)).not.toEqual(Buffer.from(legacyData));
        } finally {
            jest.useRealTimers();
        }
    });

    it("waits past the availability timeout for interactive encryption prompts", async () => {
        jest.useFakeTimers();
        try {
            mockEncryptPending = true;
            const data = jsonValue("prompted-value");
            const writePromise = writePersistFile(legacyFilePath, prefix, data);
            await jest.advanceTimersByTimeAsync(10_000);
            expect(mockEncryptPendingResolvers).toHaveLength(1);
            mockEncryptPendingResolvers[0]();
            await expect(writePromise).resolves.toBe("safe");

            expect(fs.readFileSync(getSafeStorageFilePath(legacyFilePath), "utf8")).toBe(`safe:${data}`);
        } finally {
            jest.useRealTimers();
        }
    });

    it("returns unreadable without quarantining when decryptStringAsync stays pending", async () => {
        jest.useFakeTimers();
        try {
            const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
            fs.writeFileSync(safeStorageFilePath, "safe:value");
            let decryptStarted!: () => void;
            const decryptStartedPromise = new Promise<void>((resolve) => {
                decryptStarted = resolve;
            });
            mockDecryptPending = true;
            mockDecryptPendingStarted = decryptStarted;
            const readPromise = readPersistFile(legacyFilePath, prefix);
            await decryptStartedPromise;
            await jest.advanceTimersByTimeAsync(60_000);
            await expect(readPromise).resolves.toEqual({ status: "unreadable" });

            expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe("safe:value");
            expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
            await jest.advanceTimersByTimeAsync(5_000);
        } finally {
            jest.useRealTimers();
        }
    });

    it("caches decrypt timeouts for a short cooldown across reads and files", async () => {
        jest.useFakeTimers();
        try {
            const data = jsonValue("value");
            const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
            fs.writeFileSync(safeStorageFilePath, `safe:${data}`);
            const otherLegacyFilePath = path.join(tempDir, "other.json");
            fs.writeFileSync(getSafeStorageFilePath(otherLegacyFilePath), `safe:${data}`);
            let decryptStarted!: () => void;
            const decryptStartedPromise = new Promise<void>((resolve) => {
                decryptStarted = resolve;
            });
            mockDecryptPending = true;
            mockDecryptPendingStarted = decryptStarted;
            const firstRead = readPersistFile(legacyFilePath, prefix);
            await decryptStartedPromise;
            await jest.advanceTimersByTimeAsync(60_000);
            await expect(firstRead).resolves.toEqual({ status: "unreadable" });
            expect(mockDecryptCount).toBe(1);

            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
            await expect(readPersistFile(otherLegacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
            expect(mockDecryptCount).toBe(1);

            mockDecryptPending = false;
            await jest.advanceTimersByTimeAsync(5_000);
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data });
            expect(mockDecryptCount).toBe(2);
        } finally {
            jest.useRealTimers();
        }
    });

    it("falls back to legacy encryption when Linux safe storage produces a v10 hardcoded-key ciphertext", async () => {
        const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
        Object.defineProperty(process, "platform", { value: "linux" });
        mockStorageBackend = "gnome_libsecret";
        mockEncryptPrefix = "v10:";
        const legacyData = jsonValue("plain-text");
        try {
            await writePersistFile(legacyFilePath, prefix, legacyData);
        } finally {
            Object.defineProperty(process, "platform", platformDescriptor);
        }

        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
    });

    it("uses safe storage on Linux when async encryption produces a keyring ciphertext", async () => {
        const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
        Object.defineProperty(process, "platform", { value: "linux" });
        mockStorageBackend = "basic_text";
        mockEncryptPrefix = "v11:";
        mockDecryptPrefix = "v11:";
        const legacyData = jsonValue("plain-text");
        try {
            await writePersistFile(legacyFilePath, prefix, legacyData);
        } finally {
            Object.defineProperty(process, "platform", platformDescriptor);
        }

        expect(fs.readFileSync(getSafeStorageFilePath(legacyFilePath), "utf8")).toBe(`v11:${legacyData}`);
    });

    it("treats Linux v10 hardcoded-key probe results as unavailable without quarantining unknown-tag files", async () => {
        const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
        Object.defineProperty(process, "platform", { value: "linux" });
        mockEncryptPrefix = "v10:";
        mockDecryptPrefix = "v10:";
        const legacyEncrypted = encryptPersistLegacy(jsonValue("legacy-value"), prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const safeEncrypted = Buffer.from("untagged-safe-value", "utf8");
        fs.writeFileSync(safeStorageFilePath, safeEncrypted);
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        } finally {
            Object.defineProperty(process, "platform", platformDescriptor);
        }

        expect(fs.readFileSync(safeStorageFilePath)).toEqual(safeEncrypted);
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("treats a Linux v10 hardcoded-key safe storage file as unavailable without quarantining it", async () => {
        const platformDescriptor = Object.getOwnPropertyDescriptor(process, "platform");
        Object.defineProperty(process, "platform", { value: "linux" });
        mockEncryptPrefix = "v11:";
        mockDecryptPrefix = "v11:";
        const legacyEncrypted = encryptPersistLegacy(jsonValue("legacy-value"), prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const safeEncrypted = Buffer.from("v10:safe-value", "utf8");
        fs.writeFileSync(safeStorageFilePath, safeEncrypted);
        try {
            await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "unreadable" });
        } finally {
            Object.defineProperty(process, "platform", platformDescriptor);
        }

        expect(fs.readFileSync(safeStorageFilePath)).toEqual(safeEncrypted);
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
    });

    it("reads and does not migrate legacy data when Safe Storage is unavailable", async () => {
        mockEncryptionAvailable = false;
        const legacyData = jsonValue("legacy-plain-text");
        const legacyEncrypted = encryptPersistLegacy(legacyData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
    });

    it("falls back to legacy writes when Safe Storage fails while a safe file exists", async () => {
        fs.writeFileSync(legacyFilePath, encryptPersistLegacy("legacy-value", prefix, legacyFilePath));
        const currentData = jsonValue("current-value");
        await writePersistFile(legacyFilePath, prefix, currentData);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const updatedData = jsonValue("updated-value");
        mockEncryptReject = true;

        await new Promise((resolve) => setTimeout(resolve, 10));
        await writePersistFile(legacyFilePath, prefix, updatedData);

        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: updatedData });

        mockEncryptReject = false;
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: updatedData });
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${updatedData}`);
    });

    it("moves away a stale safe file before falling back to legacy so cleanup failures cannot make it authoritative", async () => {
        fs.writeFileSync(legacyFilePath, encryptPersistLegacy("legacy-value", prefix, legacyFilePath));
        const currentData = jsonValue("current-value");
        await writePersistFile(legacyFilePath, prefix, currentData);
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const updatedData = jsonValue("updated-value");
        mockEncryptReject = true;

        const originalRm = fs.promises.rm.bind(fs.promises);
        const rmSpy = jest.spyOn(fs.promises, "rm").mockImplementation(async (filePath, options) => {
            if (typeof filePath === "string"
                && filePath.startsWith(`${safeStorageFilePath}.`)
                && filePath.endsWith(".tmp")) {
                throw new Error("remove failed");
            }
            return originalRm(filePath, options);
        });
        try {
            await expect(writePersistFile(legacyFilePath, prefix, updatedData)).resolves.toBe("legacy");
        } finally {
            rmSpy.mockRestore();
        }

        expect(fs.existsSync(safeStorageFilePath)).toBe(false);
        mockEncryptReject = false;
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: updatedData });
    });

    it("ignores an older version's empty legacy snapshot when the safe file exists", async () => {
        const legacyData = jsonValue("legacy-value");
        const legacyEncrypted = encryptPersistLegacy(legacyData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        expect(fs.existsSync(safeStorageFilePath)).toBe(true);

        const downgradedEncrypted = encryptPersistLegacy("{}", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, downgradedEncrypted);
        const future = new Date(Date.now() + 60_000);
        fs.utimesSync(legacyFilePath, future, future);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
        expect(fs.readFileSync(legacyFilePath)).toEqual(downgradedEncrypted);
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${legacyData}`);
    });

    it("prefers the safe file over an equal-mtime legacy file with different data", async () => {
        const legacyData = jsonValue("legacy-value");
        const legacyEncrypted = encryptPersistLegacy(legacyData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);

        const downgradedData = jsonValue("downgraded-value");
        const downgradedEncrypted = encryptPersistLegacy(downgradedData, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, downgradedEncrypted);
        const future = new Date(Date.now() + 60_000);
        fs.utimesSync(legacyFilePath, future, future);
        fs.utimesSync(safeStorageFilePath, future, future);

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${legacyData}`);
        expect(fs.readFileSync(legacyFilePath)).toEqual(downgradedEncrypted);
    });

    it("uses the safe file when safe and legacy files have equal mtimes and identical data", async () => {
        const data = jsonValue("same-value");
        const legacyEncrypted = encryptPersistLegacy(data, prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data });
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const future = new Date(Date.now() + 60_000);
        fs.utimesSync(legacyFilePath, future, future);
        fs.utimesSync(safeStorageFilePath, future, future);
        mockShouldReEncrypt = true;
        mockEncryptCount = 0;

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data });
        expect(mockEncryptCount).toBe(1);
        expect(fs.readFileSync(safeStorageFilePath, "utf8")).toBe(`safe:${data}`);
    });

    it("keeps the legacy file on every successful write", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);

        await writePersistFile(legacyFilePath, prefix, "updated-value");

        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
        expect(fs.readFileSync(getSafeStorageFilePath(legacyFilePath), "utf8")).toBe("safe:updated-value");
    });

    it("keeps the updated legacy file when Safe Storage is unavailable", async () => {
        mockEncryptionAvailable = false;
        fs.writeFileSync(legacyFilePath, encryptPersistLegacy(jsonValue("legacy-value"), prefix, legacyFilePath));
        const updatedData = jsonValue("updated-value");

        await writePersistFile(legacyFilePath, prefix, updatedData);

        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: updatedData });
    });

    it("preserves the legacy file if atomic write fails", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("rename failed"));
        try {
            await expect(
                writePersistFile(legacyFilePath, prefix, "updated-value"),
            ).rejects.toThrow("rename failed");
        } finally {
            renameSpy.mockRestore();
        }

        expect(fs.readFileSync(legacyFilePath)).toEqual(legacyEncrypted);
    });

    it("writes owner-only legacy fallback files when Safe Storage is unavailable", async () => {
        mockEncryptionAvailable = false;
        await writePersistFile(legacyFilePath, prefix, jsonValue("plain-text"));

        expect(fs.existsSync(legacyFilePath)).toBe(true);
        if (process.platform !== "win32") {
            expect(fs.statSync(legacyFilePath).mode & 0o777).toBe(0o600);
        }
    });

    it("restricts permissions on existing legacy files when reading them", async () => {
        if (process.platform === "win32") {
            return;
        }
        mockEncryptionAvailable = false;
        const legacyData = jsonValue("plain-text");
        fs.writeFileSync(legacyFilePath, encryptPersistLegacy(legacyData, prefix, legacyFilePath), { mode: 0o644 });

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data: legacyData });

        expect(fs.statSync(legacyFilePath).mode & 0o777).toBe(0o600);
    });

    it("serializes operations on extensionless legacy paths and their safe files", async () => {
        const extensionlessLegacyFilePath = path.join(tempDir, "secrets");
        const extensionlessSafeFilePath = getSafeStorageFilePath(extensionlessLegacyFilePath);
        expect(extensionlessSafeFilePath).toBe(path.join(tempDir, "secrets.safe"));
        fs.writeFileSync(extensionlessSafeFilePath, "corrupted");

        let releaseQuarantine!: () => void;
        const quarantineGate = new Promise<void>((resolve) => {
            releaseQuarantine = resolve;
        });
        let quarantineStarted!: () => void;
        const quarantineStartedPromise = new Promise<void>((resolve) => {
            quarantineStarted = resolve;
        });
        const originalRename = fs.promises.rename.bind(fs.promises);
        const renameSpy = jest.spyOn(fs.promises, "rename").mockImplementation(async (oldPath, newPath) => {
            if (oldPath === extensionlessSafeFilePath && String(newPath).endsWith(".corrupt")) {
                quarantineStarted();
                await quarantineGate;
            }
            return originalRename(oldPath, newPath);
        });
        const writeFileSpy = jest.spyOn(fs.promises, "writeFile");
        try {
            const readPromise = readPersistFile(extensionlessLegacyFilePath, prefix);
            await quarantineStartedPromise;
            const writePromise = writePersistFile(extensionlessLegacyFilePath, prefix, jsonValue("fresh-value"));
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(writeFileSpy).not.toHaveBeenCalled();
            releaseQuarantine();
            await expect(readPromise).resolves.toEqual({ status: "missing" });
            await writePromise;
        } finally {
            releaseQuarantine();
            renameSpy.mockRestore();
            writeFileSpy.mockRestore();
        }
        await expect(readPersistFile(extensionlessLegacyFilePath, prefix)).resolves.toEqual({
            status: "ok",
            data: jsonValue("fresh-value"),
        });
    });

    it("removes safe storage, legacy, and legacy backup files with removePersistFile", async () => {
        fs.writeFileSync(legacyFilePath, encryptPersistLegacy("legacy-value", prefix, legacyFilePath));
        await writePersistFile(legacyFilePath, prefix, "current-value");
        expect(fs.existsSync(legacyFilePath)).toBe(true);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);

        await removePersistFile(legacyFilePath);

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
    });

    it("removes quarantined files along with safe storage and legacy files", async () => {
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        fs.writeFileSync(safeStorageFilePath, "corrupted");
        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "missing" });
        expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(1);

        await removePersistFile(legacyFilePath);

        expect(fs.readdirSync(tempDir)).toHaveLength(0);
    });

    it("removes the legacy file and reports the error when removing the safe file fails", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        await writePersistFile(legacyFilePath, prefix, "current-value");
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const originalRm = fs.promises.rm.bind(fs.promises);
        const rmSpy = jest.spyOn(fs.promises, "rm").mockImplementation(async (filePath, options) => {
            if (filePath === safeStorageFilePath) {
                throw Object.assign(new Error("resource busy"), { code: "EBUSY" });
            }
            return originalRm(filePath, options);
        });
        try {
            await expect(removePersistFile(legacyFilePath)).rejects.toThrow("resource busy");
        } finally {
            rmSpy.mockRestore();
        }

        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.existsSync(`${legacyFilePath}.backup`)).toBe(false);
    });

    it("retries transient removal failures with removePersistFile", async () => {
        const legacyEncrypted = encryptPersistLegacy("legacy-value", prefix, legacyFilePath);
        fs.writeFileSync(legacyFilePath, legacyEncrypted);
        await writePersistFile(legacyFilePath, prefix, "current-value");
        const rmSpy = jest.spyOn(fs.promises, "rm").mockRejectedValueOnce(
            Object.assign(new Error("resource busy"), { code: "EBUSY" }),
        );
        try {
            await expect(removePersistFile(legacyFilePath)).resolves.toBeUndefined();
        } finally {
            rmSpy.mockRestore();
        }

        expect(fs.existsSync(legacyFilePath)).toBe(false);
        expect(fs.existsSync(getSafeStorageFilePath(legacyFilePath))).toBe(false);
    });

    it("removes orphaned temporary files on read and removal", async () => {
        const data = jsonValue("plain-text");
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const orphanedTemp = `${safeStorageFilePath}.${process.pid}.abcdef.tmp`;
        const otherTemp = path.join(tempDir, "other.json.123.abcdef.tmp");
        fs.writeFileSync(safeStorageFilePath, `safe:${data}`);
        fs.writeFileSync(orphanedTemp, "secret");
        fs.writeFileSync(otherTemp, "secret");

        await expect(readPersistFile(legacyFilePath, prefix)).resolves.toEqual({ status: "ok", data });
        expect(fs.existsSync(orphanedTemp)).toBe(false);
        expect(fs.existsSync(otherTemp)).toBe(true);

        fs.writeFileSync(orphanedTemp, "secret");
        await removePersistFile(legacyFilePath);
        expect(fs.existsSync(orphanedTemp)).toBe(false);
        expect(fs.existsSync(otherTemp)).toBe(true);
    });

    it("keeps the safe file and reports the error when removing the legacy file fails", async () => {
        await writePersistFile(legacyFilePath, prefix, "current-value");
        fs.writeFileSync(legacyFilePath, encryptPersistLegacy("legacy-value", prefix, legacyFilePath));
        const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
        const originalRm = fs.promises.rm.bind(fs.promises);
        const rmSpy = jest.spyOn(fs.promises, "rm").mockImplementation(async (filePath, options) => {
            if (filePath === legacyFilePath) {
                throw Object.assign(new Error("permission denied"), { code: "EACCES" });
            }
            return originalRm(filePath, options);
        });
        try {
            await expect(removePersistFile(legacyFilePath)).rejects.toThrow("permission denied");
        } finally {
            rmSpy.mockRestore();
        }

        expect(fs.existsSync(safeStorageFilePath)).toBe(true);
        expect(fs.existsSync(legacyFilePath)).toBe(true);
    });
});
