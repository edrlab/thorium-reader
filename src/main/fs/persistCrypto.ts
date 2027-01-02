// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import debug_ from "debug";
import { safeStorage } from "electron";
import { uuidv4 } from "readium-desktop/utils/uuid";

const debug = debug_("readium-desktop:persistCrypto");

const AES_BLOCK_SIZE = 16;
const SAFE_STORAGE_SUFFIX = ".safe";
const LEGACY_BACKUP_SUFFIX = ".backup";
const PERSIST_FILE_MODE = 0o600;
// Valid legacy-encrypted files are kept in place after migration so users who
// revert to an older Thorium version after an unsatisfactory update can still
// read them. Set to true in a later release, once most users have migrated, to
// delete these obsolete files (and corrupt legacy backups) instead.
const DELETE_OLD_ENCRYPTED_PERSISTED_DATA = false;
// Interactive OS keychain prompts can require more than a few seconds to complete.
const SAFE_STORAGE_TIMEOUT_MS = 60_000;
// Keep encryption within the 60s shutdown force-quit budget so the legacy
// fallback write still has time to complete before the app exits.
const SAFE_STORAGE_WRITE_TIMEOUT_MS = 45_000;
const SAFE_STORAGE_RETRY_COOLDOWN_MS = 5_000;
const FILE_OPERATION_RETRY_DELAYS_MS = [100, 300, 900];
const TRANSIENT_FILE_ERROR_CODES = new Set(["EACCES", "EBUSY", "EPERM"]);

const retryTransientFileOperation = async (
    label: string,
    filePath: string,
    operation: () => Promise<void>,
): Promise<void> => {
    for (let attempt = 0; ; attempt++) {
        try {
            await operation();
            return;
        } catch (e) {
            const retryDelay = FILE_OPERATION_RETRY_DELAYS_MS[attempt];
            const code = (e as NodeJS.ErrnoException)?.code;
            if (!code || !TRANSIENT_FILE_ERROR_CODES.has(code) || retryDelay === undefined) {
                throw e;
            }
            debug(label, "failed, retrying", filePath, code, retryDelay);
            await new Promise((resolve) => setTimeout(resolve, retryDelay));
        }
    }
};

const persistOperationQueues = new Map<string, Promise<void>>();

const getLogicalPersistFilePath = (filePath: string): string => {
    if (filePath.endsWith(SAFE_STORAGE_SUFFIX)) {
        return filePath.slice(0, -SAFE_STORAGE_SUFFIX.length);
    }
    const ext = path.extname(filePath);
    const base = filePath.slice(0, filePath.length - ext.length);
    if (base.endsWith(SAFE_STORAGE_SUFFIX)) {
        return `${base.slice(0, -SAFE_STORAGE_SUFFIX.length)}${ext}`;
    }
    return filePath;
};

const serializePersistOperation = async <T>(
    filePath: string,
    operation: () => Promise<T>,
): Promise<T> => {
    const key = path.resolve(getLogicalPersistFilePath(filePath));
    const existing = persistOperationQueues.get(key);
    const previous = existing !== undefined ? existing : Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
        release = resolve;
    });
    const tail = previous.then(() => current);
    persistOperationQueues.set(key, tail);
    await previous;
    try {
        return await operation();
    } finally {
        release();
        if (persistOperationQueues.get(key) === tail) {
            persistOperationQueues.delete(key);
        }
    }
};

const writeFileAtomic = async (filePath: string, data: Buffer): Promise<void> => {
    const tempFilePath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try {
        await fs.promises.writeFile(tempFilePath, data, { mode: PERSIST_FILE_MODE, flush: true });
        await retryTransientFileOperation("writeFileAtomic: rename", filePath, () => fs.promises.rename(tempFilePath, filePath));
    } catch (e) {
        try {
            await fs.promises.rm(tempFilePath, { force: true });
        } catch (cleanupError) {
            debug("writeFileAtomic: cleanup failed", tempFilePath, cleanupError);
        }
        throw e;
    }
};

// Legacy (pre Safe Storage) encryption, kept to migrate existing files.

const getKey = (k: string): Buffer => {

    const checkSum = crypto.createHash("sha256");
    checkSum.update(k);
    const hash = checkSum.digest("hex").toUpperCase();
    // const salt = crypto.randomBytes(16).toString("hex");
    // const hash = crypto.pbkdf2Sync(k, salt, 1000, 32, "sha256").toString("hex");
    const keyBuff = Buffer.from(hash, "hex");

    return keyBuff;
};

const getIV = (t: string): Buffer => {

    const ivBuff_ = Buffer.from(t + uuidv4());
    const ivBuff = ivBuff_.slice(0, AES_BLOCK_SIZE);

    return ivBuff;
};

export const encryptPersistLegacy = (plainText: string, prefix: string, k: string): Buffer | undefined => {

    try {
        const keyBuff = getKey(k);
        const ivBuff = getIV(prefix);

        const encrypteds: Buffer[] = [];
        encrypteds.push(ivBuff);
        const encryptStream = crypto.createCipheriv("aes-256-cbc",
            keyBuff,
            ivBuff);
        encryptStream.setAutoPadding(true);

        const buff1 = encryptStream.update(prefix + plainText, "utf8");
        if (buff1) {
            encrypteds.push(buff1);
        }
        const buff2 = encryptStream.final();
        if (buff2) {
            encrypteds.push(buff2);
        }
        const encrypted = Buffer.concat(encrypteds);
        // const base64 = Buffer.from(encrypted).toString("base64");
        return encrypted;
    } catch (e) {
        debug("encryptPersistLegacy", e);
    }
    return undefined;
};

export const decryptPersistLegacy = (encrypted_: Buffer, prefix: string, k: string): string | undefined | null => {

    try {
        const keyBuff = getKey(k);
        const ivBuff = encrypted_.slice(0, AES_BLOCK_SIZE);
        const encrypted = encrypted_.slice(AES_BLOCK_SIZE);

        const decrypteds: Buffer[] = [];
        const decryptStream = crypto.createDecipheriv("aes-256-cbc",
            keyBuff,
            ivBuff);
        decryptStream.setAutoPadding(false);
        const buff1 = decryptStream.update(encrypted);
        if (buff1) {
            decrypteds.push(buff1);
        }
        const buff2 = decryptStream.final();
        if (buff2) {
            decrypteds.push(buff2);
        }
        const decrypted = Buffer.concat(decrypteds);
        if (decrypted.length === 0) {
            return null;
        }
        const nPaddingBytes = decrypted[decrypted.length - 1];
        if (nPaddingBytes < 1 || nPaddingBytes > AES_BLOCK_SIZE || nPaddingBytes > decrypted.length) {
            return null;
        }
        for (let i = decrypted.length - nPaddingBytes; i < decrypted.length; i++) {
            if (decrypted[i] !== nPaddingBytes) {
                return null;
            }
        }
        const size = decrypted.length - nPaddingBytes;
        const decryptedStr = decrypted.slice(0, size).toString("utf8");
        if (decryptedStr.startsWith(prefix)) {
            return decryptedStr.substr(prefix.length);
        }
        return null;
    } catch (e) {
        debug("decryptPersistLegacy", e);
    }
    return undefined;
};

// Electron Safe Storage encryption.

const TEMPORARY_ERROR_CODES = new Set([
    "EACCES",
    "EAGAIN",
    "EBUSY",
    "EINTR",
    "EIO",
    "EMFILE",
    "ENFILE",
    "ENOMEM",
    "EPERM",
    "ETIMEDOUT",
    "EWOULDBLOCK",
]);

const isTemporaryError = (e: unknown): boolean => {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code && TEMPORARY_ERROR_CODES.has(code)) {
        return true;
    }
    const message = e instanceof Error ? e.message.toLowerCase() : "";
    if (/locked|busy|temporar|unavailable|not available|interrupted|not allowed|interaction/.test(message)) {
        return true;
    }
    // Unknown decryption failures are treated as temporary to avoid quarantining
    // valid credentials when the OS keychain is unavailable.
    return !/invalid|corrupt|decrypt|cipher|malformed|padding/.test(message);
};

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> => {
    let timeout: NodeJS.Timeout | undefined;
    try {
        return await Promise.race([
            promise,
            new Promise<undefined>((resolve) => {
                timeout = setTimeout(() => resolve(undefined), timeoutMs);
            }),
        ]);
    } finally {
        if (timeout) {
            clearTimeout(timeout);
        }
    }
};

let availabilityCheck: Promise<boolean> | undefined;
let timedOutAvailabilityCheck: Promise<boolean> | undefined;
let availabilityDeadline = 0;
let availabilityRetryAfter = 0;
let decryptCooldown = false;
let decryptCooldownTimer: NodeJS.Timeout | undefined;

const markDecryptTimeout = (): void => {
    decryptCooldown = true;
    if (decryptCooldownTimer) {
        clearTimeout(decryptCooldownTimer);
    }
    decryptCooldownTimer = setTimeout(() => {
        decryptCooldown = false;
        decryptCooldownTimer = undefined;
    }, SAFE_STORAGE_RETRY_COOLDOWN_MS);
    decryptCooldownTimer.unref?.();
};

const startAvailabilityCheck = (): Promise<boolean> => {
    const check = (async () => {
        try {
            const available = await safeStorage.isAsyncEncryptionAvailable();
            if (!available) {
                debug("isSafeStorageAvailable: encryption unavailable");
                return false;
            }
            return true;
        } catch (e) {
            debug("isSafeStorageAvailable", e);
            return false;
        }
    })();
    const tracked = check.finally(() => {
        if (availabilityCheck === tracked) {
            availabilityCheck = undefined;
            availabilityRetryAfter = 0;
        }
        if (timedOutAvailabilityCheck === tracked) {
            timedOutAvailabilityCheck = undefined;
            availabilityRetryAfter = 0;
        }
    });
    return tracked;
};

const isSafeStorageAvailable = async (): Promise<boolean> => {
    if (availabilityCheck === undefined) {
        if (Date.now() < availabilityRetryAfter) {
            debug("isSafeStorageAvailable: cooling down after timed out availability check");
            return false;
        }
        availabilityDeadline = Date.now() + SAFE_STORAGE_TIMEOUT_MS;
        availabilityRetryAfter = 0;
        availabilityCheck = startAvailabilityCheck();
    }
    const remainingMs = availabilityDeadline - Date.now();
    if (remainingMs <= 0) {
        if (availabilityCheck !== undefined) {
            debug("isSafeStorageAvailable: availability check timed out");
            timedOutAvailabilityCheck = availabilityCheck;
            availabilityCheck = undefined;
            availabilityRetryAfter = Date.now() + SAFE_STORAGE_RETRY_COOLDOWN_MS;
        }
        return false;
    }
    const available = await withTimeout(availabilityCheck, remainingMs);
    if (available === undefined) {
        if (availabilityCheck !== undefined) {
            debug("isSafeStorageAvailable: availability check timed out");
            timedOutAvailabilityCheck = availabilityCheck;
            availabilityCheck = undefined;
            availabilityRetryAfter = Date.now() + SAFE_STORAGE_RETRY_COOLDOWN_MS;
        }
        return false;
    }
    if (!available) {
        debug("isSafeStorageAvailable: encryption unavailable");
        return false;
    }
    return true;
};

const getLinuxProviderTag = (encrypted: Buffer): string | undefined => {
    if (encrypted.length < 3) {
        return undefined;
    }
    const tag = encrypted.subarray(0, 3).toString("ascii");
    return tag === "v10" || tag === "v11" || tag === "v12" ? tag : undefined;
};

const encryptPersistSafe = async (plainText: string): Promise<Buffer | undefined> => {
    const deadline = Date.now() + SAFE_STORAGE_WRITE_TIMEOUT_MS;
    try {
        const available = await withTimeout(
            isSafeStorageAvailable(),
            Math.max(1, deadline - Date.now()),
        );
        if (!available) {
            debug("encryptPersistSafe: encryption unavailable");
            return undefined;
        }
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
            debug("encryptPersistSafe: encryption timed out");
            return undefined;
        }
        const encrypted = await withTimeout(
            safeStorage.encryptStringAsync(plainText),
            remainingMs,
        );
        if (!encrypted || encrypted.length === 0) {
            debug("encryptPersistSafe: encryption timed out or returned an empty buffer");
            return undefined;
        }
        // On Linux, the hardcoded-key backend produces a "v10" ciphertext,
        // unlike keyring/portal providers ("v11"/"v12").
        if (process.platform === "linux" && getLinuxProviderTag(encrypted) === "v10") {
            debug("encryptPersistSafe: hardcoded-key ciphertext is not secure");
            return undefined;
        }
        return encrypted;
    } catch (e) {
        debug("encryptPersistSafe", e);
    }
    return undefined;
};

const probeSafeStorage = async (): Promise<{ keyAvailable: boolean; providerTag?: string }> => {
    const probePlainText = `thorium-safe-storage-probe-${crypto.randomBytes(16).toString("hex")}`;
    try {
        const encryptedProbe = await withTimeout(
            safeStorage.encryptStringAsync(probePlainText),
            SAFE_STORAGE_TIMEOUT_MS,
        );
        if (!encryptedProbe) {
            markDecryptTimeout();
            return { keyAvailable: false };
        }
        const providerTag = process.platform === "linux" ? getLinuxProviderTag(encryptedProbe) : undefined;
        if (process.platform === "linux" && providerTag === "v10") {
            debug("probeSafeStorage: hardcoded-key ciphertext is not secure");
            return { keyAvailable: false, providerTag };
        }
        const decryptedProbe = await withTimeout(
            safeStorage.decryptStringAsync(encryptedProbe),
            SAFE_STORAGE_TIMEOUT_MS,
        );
        if (!decryptedProbe) {
            markDecryptTimeout();
        }
        return {
            keyAvailable: decryptedProbe?.result === probePlainText,
            providerTag,
        };
    } catch (e) {
        debug("probeSafeStorage", e);
        return { keyAvailable: false };
    }
};

type TSafeDecryptResult =
    | { status: "ok"; data: string; shouldReEncrypt: boolean }
    | { status: "unavailable" }
    | { status: "corrupt" };

const decryptPersistSafe = async (encrypted: Buffer): Promise<TSafeDecryptResult> => {
    const decryptOnce = async (): Promise<TSafeDecryptResult> => {
        const decrypted = await withTimeout(
            safeStorage.decryptStringAsync(encrypted),
            SAFE_STORAGE_TIMEOUT_MS,
        );
        if (!decrypted) {
            debug("decryptPersistSafe: decryption timed out");
            markDecryptTimeout();
            return { status: "unavailable" };
        }
        if (!decrypted.result) {
            return { status: "corrupt" };
        }
        return { status: "ok", data: decrypted.result, shouldReEncrypt: decrypted.shouldReEncrypt };
    };

    if (decryptCooldown) {
        debug("decryptPersistSafe: cooling down after decrypt timeout");
        return { status: "unavailable" };
    }
    if (!await isSafeStorageAvailable()) {
        debug("decryptPersistSafe: encryption unavailable");
        return { status: "unavailable" };
    }
    if (process.platform === "linux" && getLinuxProviderTag(encrypted) === "v10") {
        debug("decryptPersistSafe: hardcoded-key ciphertext is not secure");
        return { status: "unavailable" };
    }
    try {
        return await decryptOnce();
    } catch (e) {
        debug("decryptPersistSafe", e);
        if (isTemporaryError(e)) {
            return { status: "unavailable" };
        }
        const probe = await probeSafeStorage();
        if (!probe.keyAvailable) {
            return { status: "unavailable" };
        }
        if (process.platform === "linux") {
            const encryptedTag = getLinuxProviderTag(encrypted);
            if (encryptedTag && encryptedTag !== probe.providerTag) {
                debug("decryptPersistSafe: provider tag mismatch", encryptedTag, probe.providerTag);
                return { status: "unavailable" };
            }
        }
        try {
            return await decryptOnce();
        } catch (retryError) {
            debug("decryptPersistSafe: retry failed", retryError);
            return isTemporaryError(retryError) ? { status: "unavailable" } : { status: "corrupt" };
        }
    }
};

export const getSafeStorageFilePath = (legacyFilePath: string): string => {
    const ext = path.extname(legacyFilePath);
    const base = legacyFilePath.slice(0, legacyFilePath.length - ext.length);
    return `${base}${SAFE_STORAGE_SUFFIX}${ext}`;
};

const getLegacyBackupFilePath = (legacyFilePath: string): string =>
    `${legacyFilePath}${LEGACY_BACKUP_SUFFIX}`;

const removeLegacyPersistFile = async (legacyFilePath: string, label: string): Promise<void> => {
    if (DELETE_OLD_ENCRYPTED_PERSISTED_DATA) {
        await retryTransientFileOperation(
            label,
            legacyFilePath,
            () => fs.promises.rm(legacyFilePath, { force: true }),
        );
        return;
    }
    const backupFilePath = getLegacyBackupFilePath(legacyFilePath);
    await retryTransientFileOperation(
        label,
        legacyFilePath,
        async () => {
            try {
                await fs.promises.access(legacyFilePath);
                await fs.promises.rename(legacyFilePath, backupFilePath);
                debug(label, "backed up legacy file", legacyFilePath, "to", backupFilePath);
            } catch (e) {
                if ((e as NodeJS.ErrnoException).code === "ENOENT") {
                    return;
                }
                throw e;
            }
        },
    );
};

const retireLegacyPersistFile = async (legacyFilePath: string, label: string): Promise<void> => {
    if (!DELETE_OLD_ENCRYPTED_PERSISTED_DATA) {
        return;
    }
    await retryTransientFileOperation(
        label,
        legacyFilePath,
        () => fs.promises.rm(legacyFilePath, { force: true }),
    );
};

const retireLegacyPersistFileBestEffort = async (legacyFilePath: string, label: string): Promise<void> => {
    try {
        await retireLegacyPersistFile(legacyFilePath, label);
    } catch (e) {
        debug(label, "failed", legacyFilePath, e);
    }
};

const restrictLegacyFilePermissions = async (legacyFilePath: string): Promise<void> => {
    if (process.platform === "win32") {
        return;
    }
    try {
        const stat = await fs.promises.stat(legacyFilePath);
        if ((stat.mode & 0o777) !== PERSIST_FILE_MODE) {
            await fs.promises.chmod(legacyFilePath, PERSIST_FILE_MODE);
        }
    } catch (e) {
        debug("restrictLegacyFilePermissions", legacyFilePath, e);
    }
};

export type TPersistReadResult =
    | { status: "missing" }
    | { status: "ok"; data: string }
    | { status: "unreadable" };

const quarantinePersistFileUnsafe = async (filePath: string): Promise<void> => {
    const quarantineFilePath = `${filePath}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.corrupt`;
    try {
        await retryTransientFileOperation(
            "quarantinePersistFile: rename",
            filePath,
            () => fs.promises.rename(filePath, quarantineFilePath),
        );
        debug("quarantinePersistFile: moved corrupt file", filePath, "to", quarantineFilePath);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
            return;
        }
        throw e;
    }
};

const removeOrphanedPersistFiles = async (filePaths: string[], suffixes: string[]): Promise<void> => {
    const dir = path.dirname(filePaths[0]);
    const basenamePrefixes = filePaths.map((filePath) => `${path.basename(filePath)}.`);
    let entries: string[];
    try {
        entries = await fs.promises.readdir(dir);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
            return;
        }
        throw e;
    }
    const orphanedPaths = entries
        .filter((name) => suffixes.some((suffix) => name.endsWith(suffix))
            && basenamePrefixes.some((prefix) => name.startsWith(prefix)))
        .map((name) => path.join(dir, name));
    await Promise.all(orphanedPaths.map((orphanedPath) =>
        retryTransientFileOperation(
            "removeOrphanedPersistFiles",
            orphanedPath,
            () => fs.promises.rm(orphanedPath, { force: true }),
        ),
    ));
};

const cleanedOrphanedTempPaths = new Set<string>();

const cleanupOrphanedTempFiles = async (filePaths: string[]): Promise<void> => {
    const cleanupKey = filePaths[0];
    if (cleanedOrphanedTempPaths.has(cleanupKey)) {
        return;
    }
    cleanedOrphanedTempPaths.add(cleanupKey);
    try {
        await removeOrphanedPersistFiles(filePaths, [".tmp"]);
    } catch (e) {
        debug("cleanupOrphanedTempFiles", e);
    }
};

const readFileIfExists = async (filePath: string): Promise<Buffer | undefined> => {
    try {
        return await fs.promises.readFile(filePath);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
            return undefined;
        }
        throw e;
    }
};

const getFileMtimeMsIfExists = async (filePath: string): Promise<number | undefined> => {
    try {
        return (await fs.promises.stat(filePath)).mtimeMs;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") {
            return undefined;
        }
        throw e;
    }
};

const isValidJson = (data: string): boolean => {
    try {
        JSON.parse(data);
        return true;
    } catch {
        return false;
    }
};

export type TPersistDataValidator = (data: string) => boolean;

const readPersistFileUnsafe = async (
    legacyFilePath: string,
    prefix: string,
    validateData: TPersistDataValidator = isValidJson,
): Promise<TPersistReadResult> => {

    const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
    const discardCorruptFile = async (filePath: string, legacyToRemove?: string): Promise<TPersistReadResult> => {
        if (legacyToRemove) {
            try {
                await removeLegacyPersistFile(legacyToRemove, "readPersistFile: remove stale legacy");
            } catch (e) {
                debug("readPersistFile: failed to remove stale legacy file", legacyToRemove, e);
                return { status: "unreadable" };
            }
        }
        try {
            await quarantinePersistFileUnsafe(filePath);
        } catch (e) {
            debug("readPersistFile: failed to quarantine corrupt file", filePath, e);
            return { status: "unreadable" };
        }
        return { status: "missing" };
    };
    const isValidData = (data: string): boolean => {
        try {
            return validateData(data);
        } catch (e) {
            debug("readPersistFile: validation failed", e);
            return false;
        }
    };

    await cleanupOrphanedTempFiles([legacyFilePath, safeStorageFilePath]);
    let safeEncrypted: Buffer | undefined;
    try {
        safeEncrypted = await readFileIfExists(safeStorageFilePath);
    } catch (e) {
        debug("readPersistFile: failed to read", safeStorageFilePath, e);
        return { status: "unreadable" };
    }
    if (safeEncrypted !== undefined && safeEncrypted.length === 0) {
        // An empty safe file is an incomplete write rather than authoritative ciphertext,
        // so quarantine it and keep reading the legacy file as a recoverable fallback.
        debug("readPersistFile: empty safe storage file", safeStorageFilePath);
        try {
            await quarantinePersistFileUnsafe(safeStorageFilePath);
        } catch (e) {
            debug("readPersistFile: failed to quarantine empty safe file", safeStorageFilePath, e);
            return { status: "unreadable" };
        }
        safeEncrypted = undefined;
    }

    if (safeEncrypted !== undefined) {
        // Writes fall back to the legacy file when Safe Storage is unavailable, and
        // older Thorium versions may write the legacy file after migration. A newer
        // legacy file therefore takes precedence until it can be migrated again.
        let safeMtimeMs: number | undefined;
        let legacyMtimeMs: number | undefined;
        try {
            [safeMtimeMs, legacyMtimeMs] = await Promise.all([
                getFileMtimeMsIfExists(safeStorageFilePath),
                getFileMtimeMsIfExists(legacyFilePath),
            ]);
        } catch (e) {
            debug("readPersistFile: failed to stat persistence files", e);
            return { status: "unreadable" };
        }
        const legacyMtimeIsNewer = legacyMtimeMs !== undefined
            && (safeMtimeMs === undefined || legacyMtimeMs > safeMtimeMs);
        const mtimesEqual = safeMtimeMs !== undefined
            && legacyMtimeMs !== undefined
            && legacyMtimeMs === safeMtimeMs;
        if (legacyMtimeIsNewer) {
            let legacyEncrypted: Buffer | undefined;
            try {
                legacyEncrypted = await readFileIfExists(legacyFilePath);
            } catch (e) {
                debug("readPersistFile: failed to read", legacyFilePath, e);
                return { status: "unreadable" };
            }
            if (legacyEncrypted !== undefined && legacyEncrypted.length > 0) {
                await restrictLegacyFilePermissions(legacyFilePath);
                const legacyDecrypted = decryptPersistLegacy(legacyEncrypted, prefix, legacyFilePath);
                if (legacyDecrypted && isValidData(legacyDecrypted)) {
                    const migrated = await encryptPersistSafe(legacyDecrypted);
                    if (migrated) {
                        try {
                            await writeFileAtomic(safeStorageFilePath, migrated);
                            debug("readPersistFile: migrated newer legacy", legacyFilePath, "to", safeStorageFilePath);
                            await retireLegacyPersistFileBestEffort(legacyFilePath, "readPersistFile: retire migrated legacy");
                        } catch (e) {
                            debug("readPersistFile: migration write failed", safeStorageFilePath, e);
                        }
                    }
                    return { status: "ok", data: legacyDecrypted };
                }
                debug("readPersistFile: newer legacy file failed to decrypt or validate", legacyFilePath);
                try {
                    await removeLegacyPersistFile(legacyFilePath, "readPersistFile: remove corrupt legacy");
                } catch (e) {
                    debug("readPersistFile: failed to remove corrupt legacy file", legacyFilePath, e);
                    return { status: "unreadable" };
                }
            }
            // Fall through to the safe file when the newer legacy file vanished or was corrupt.
        } else if (mtimesEqual) {
            // Equal mtimes are ambiguous: compare the decrypted payloads and fail
            // closed when they diverge instead of letting the stale file win.
            let legacyEncrypted: Buffer | undefined;
            try {
                legacyEncrypted = await readFileIfExists(legacyFilePath);
            } catch (e) {
                debug("readPersistFile: failed to read", legacyFilePath, e);
                return { status: "unreadable" };
            }
            if (legacyEncrypted !== undefined && legacyEncrypted.length > 0) {
                const legacyDecrypted = decryptPersistLegacy(legacyEncrypted, prefix, legacyFilePath);
                if (legacyDecrypted && isValidData(legacyDecrypted)) {
                    const safeDecrypted = await decryptPersistSafe(safeEncrypted);
                    if (safeDecrypted.status === "unavailable") {
                        debug("readPersistFile: safe storage unavailable while comparing equal mtimes", safeStorageFilePath);
                        return { status: "unreadable" };
                    }
                    if (safeDecrypted.status === "ok" && isValidData(safeDecrypted.data)
                        && safeDecrypted.data !== legacyDecrypted) {
                        debug("readPersistFile: ambiguous equal-mtime persistence files", legacyFilePath, safeStorageFilePath);
                        return { status: "unreadable" };
                    }
                }
            }
            // Fall through to the safe file when the payloads agree or the safe
            // file is the only readable one.
        }
    }

    if (safeEncrypted !== undefined) {
        // Once present, the safe storage file is authoritative unless superseded by
        // a newer legacy file: never fall back to stale legacy data if it cannot be read.
        const decrypted = await decryptPersistSafe(safeEncrypted);
        if (decrypted.status === "unavailable") {
            debug("readPersistFile: safe storage unavailable", safeStorageFilePath);
            return { status: "unreadable" };
        }
        if (decrypted.status === "corrupt") {
            debug("readPersistFile: failed to decrypt", safeStorageFilePath);
            // The safe file is authoritative; quarantine the stale legacy copy too so
            // a subsequent read cannot promote it after the safe file is discarded.
            return await discardCorruptFile(safeStorageFilePath, legacyFilePath);
        }
        if (!isValidData(decrypted.data)) {
            debug("readPersistFile: safe storage data failed validation", safeStorageFilePath);
            return await discardCorruptFile(safeStorageFilePath, legacyFilePath);
        }
        if (decrypted.shouldReEncrypt) {
            const reEncrypted = await encryptPersistSafe(decrypted.data);
            if (reEncrypted) {
                try {
                    await writeFileAtomic(safeStorageFilePath, reEncrypted);
                    debug("readPersistFile: re-encrypted", safeStorageFilePath);
                } catch (e) {
                    debug("readPersistFile: re-encryption write failed", safeStorageFilePath, e);
                }
            }
        }
        // The safe file is authoritative. Keep the legacy file in place for
        // downgrade compatibility unless obsolescent data cleanup is enabled.
        await retireLegacyPersistFileBestEffort(legacyFilePath, "readPersistFile: retire stale legacy");
        return { status: "ok", data: decrypted.data };
    }

    let legacyEncrypted: Buffer | undefined;
    try {
        legacyEncrypted = await readFileIfExists(legacyFilePath);
    } catch (e) {
        debug("readPersistFile: failed to read", legacyFilePath, e);
        return { status: "unreadable" };
    }
    // Empty legacy files are left behind by non-atomic writes or interrupted writes.
    if (legacyEncrypted === undefined || legacyEncrypted.length === 0) {
        return { status: "missing" };
    }
    await restrictLegacyFilePermissions(legacyFilePath);

    const legacyDecrypted = decryptPersistLegacy(legacyEncrypted, prefix, legacyFilePath);
    if (!legacyDecrypted || !isValidData(legacyDecrypted)) {
        debug("readPersistFile: failed to decrypt or validate", legacyFilePath);
        // Legacy ciphertext is weak, so discard unreadable files instead of quarantining them.
        try {
            await removeLegacyPersistFile(legacyFilePath, "readPersistFile: remove corrupt legacy");
        } catch (e) {
            debug("readPersistFile: failed to remove corrupt legacy file", legacyFilePath, e);
            return { status: "unreadable" };
        }
        return { status: "missing" };
    }

    const migrated = await encryptPersistSafe(legacyDecrypted);
    if (migrated) {
        try {
            await writeFileAtomic(safeStorageFilePath, migrated);
            debug("readPersistFile: migrated", legacyFilePath, "to", safeStorageFilePath);
            await retireLegacyPersistFileBestEffort(legacyFilePath, "readPersistFile: retire migrated legacy");
        } catch (e) {
            debug("readPersistFile: migration write failed", safeStorageFilePath, e);
        }
    }
    return { status: "ok", data: legacyDecrypted };
};

export const readPersistFile = (
    legacyFilePath: string,
    prefix: string,
    validateData?: TPersistDataValidator,
): Promise<TPersistReadResult> =>
    serializePersistOperation(
        legacyFilePath,
        () => readPersistFileUnsafe(legacyFilePath, prefix, validateData),
    );

export type TPersistWriteResult = "safe" | "legacy";

const writePersistFileUnsafe = async (
    legacyFilePath: string,
    prefix: string,
    plainText: string,
    cleanupRemnants: boolean,
): Promise<TPersistWriteResult> => {

    const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
    const encrypted = await encryptPersistSafe(plainText);
    if (encrypted) {
        await writeFileAtomic(safeStorageFilePath, encrypted);
        await retireLegacyPersistFileBestEffort(legacyFilePath, "writePersistFile: retire legacy");
        if (cleanupRemnants) {
            await cleanupPersistFileRemnantsUnsafe(legacyFilePath, false);
        }
        return "safe";
    }
    // When Safe Storage is unavailable, keep writing the legacy format with
    // owner-only permissions so credentials are not lost. A newer legacy file
    // takes precedence on read and is migrated back on the next successful write.
    // This also covers the case where a safe file already exists but cannot be
    // encrypted to (e.g. the OS keyring is temporarily locked or unavailable).
    const legacyEncrypted = encryptPersistLegacy(plainText, prefix, legacyFilePath);
    if (!legacyEncrypted) {
        throw new Error(`encryptPersistLegacy???! ${prefix}`);
    }
    await writeFileAtomic(legacyFilePath, legacyEncrypted);
    if (cleanupRemnants) {
        await cleanupPersistFileRemnantsUnsafe(legacyFilePath, true);
    }
    return "legacy";
};

export const writePersistFile = (
    legacyFilePath: string,
    prefix: string,
    plainText: string,
    cleanupRemnants = false,
): Promise<TPersistWriteResult> =>
    serializePersistOperation(
        legacyFilePath,
        () => writePersistFileUnsafe(legacyFilePath, prefix, plainText, cleanupRemnants),
    );

const removeQuarantinedPersistFiles = async (filePaths: string[]): Promise<void> => {
    await removeOrphanedPersistFiles(filePaths, [".corrupt", ".tmp"]);
};

const cleanupPersistFileRemnantsUnsafe = async (legacyFilePath: string, preserveLegacyFilePath: boolean): Promise<void> => {
    if (!preserveLegacyFilePath) {
        let preserveNewerLegacyFile = false;
        try {
            const [legacyMtimeMs, safeMtimeMs] = await Promise.all([
                getFileMtimeMsIfExists(legacyFilePath),
                getFileMtimeMsIfExists(getSafeStorageFilePath(legacyFilePath)),
            ]);
            preserveNewerLegacyFile = legacyMtimeMs !== undefined
                && safeMtimeMs !== undefined
                && legacyMtimeMs > safeMtimeMs;
        } catch (e) {
            debug("cleanupPersistFileRemnants: failed to stat persistence files", e);
        }
        if (!preserveNewerLegacyFile) {
            await retryTransientFileOperation(
                "cleanupPersistFileRemnants: remove legacy",
                legacyFilePath,
                () => fs.promises.rm(legacyFilePath, { force: true }),
            );
        }
    }
    const legacyBackupFilePath = getLegacyBackupFilePath(legacyFilePath);
    await retryTransientFileOperation(
        "cleanupPersistFileRemnants: remove legacy backup",
        legacyBackupFilePath,
        () => fs.promises.rm(legacyBackupFilePath, { force: true }),
    );
    await removeQuarantinedPersistFiles([legacyFilePath, getSafeStorageFilePath(legacyFilePath)]);
};

export const cleanupPersistFileRemnants = (legacyFilePath: string, preserveLegacyFilePath = false): Promise<void> =>
    serializePersistOperation(legacyFilePath, () => cleanupPersistFileRemnantsUnsafe(legacyFilePath, preserveLegacyFilePath));

const removePersistFileUnsafe = async (legacyFilePath: string): Promise<void> => {
    // Remove the legacy copy first so a partial failure never leaves the safe
    // file gone while stale legacy data can still be promoted on the next read.
    await retryTransientFileOperation(
        "removePersistFile: remove legacy",
        legacyFilePath,
        () => fs.promises.rm(legacyFilePath, { force: true }),
    );
    const legacyBackupFilePath = getLegacyBackupFilePath(legacyFilePath);
    await retryTransientFileOperation(
        "removePersistFile: remove legacy backup",
        legacyBackupFilePath,
        () => fs.promises.rm(legacyBackupFilePath, { force: true }),
    );
    const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);
    await retryTransientFileOperation(
        "removePersistFile: remove safe",
        safeStorageFilePath,
        () => fs.promises.rm(safeStorageFilePath, { force: true }),
    );
    await removeQuarantinedPersistFiles([legacyFilePath, safeStorageFilePath]);
};

export const removePersistFile = (legacyFilePath: string): Promise<void> =>
    serializePersistOperation(legacyFilePath, () => removePersistFileUnsafe(legacyFilePath));
