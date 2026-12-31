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
        const nPaddingBytes = decrypted[decrypted.length - 1];
        const size = encrypted.length - nPaddingBytes;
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

const isSafeStorageAvailable = (): boolean => {
    try {
        return safeStorage.isEncryptionAvailable();
    } catch (e) {
        debug("isSafeStorageAvailable", e);
    }
    return false;
};

const encryptPersistSafe = (plainText: string): Buffer | undefined => {

    try {
        if (!isSafeStorageAvailable()) {
            debug("encryptPersistSafe: encryption unavailable");
            return undefined;
        }
        return safeStorage.encryptString(plainText);
    } catch (e) {
        debug("encryptPersistSafe", e);
    }
    return undefined;
};

const decryptPersistSafe = (encrypted: Buffer): string | undefined => {

    try {
        if (!isSafeStorageAvailable()) {
            debug("decryptPersistSafe: encryption unavailable");
            return undefined;
        }
        return safeStorage.decryptString(encrypted);
    } catch (e) {
        debug("decryptPersistSafe", e);
    }
    return undefined;
};

// New files use the same prefix as legacy files, with a different suffix,
// so that legacy files remain intact (and usable by older Thorium versions).
export const getSafeStorageFilePath = (legacyFilePath: string): string => {
    const ext = path.extname(legacyFilePath);
    const base = legacyFilePath.slice(0, legacyFilePath.length - ext.length);
    return `${base}${SAFE_STORAGE_SUFFIX}${ext}`;
};

const readFileIfExists = async (filePath: string): Promise<Buffer | undefined> => {
    try {
        return await fs.promises.readFile(filePath);
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
            debug("readFileIfExists", filePath, e);
        }
        return undefined;
    }
};

export const readPersistFile = async (legacyFilePath: string, prefix: string): Promise<string | undefined> => {

    const safeStorageFilePath = getSafeStorageFilePath(legacyFilePath);

    const safeEncrypted = await readFileIfExists(safeStorageFilePath);
    if (safeEncrypted && isSafeStorageAvailable()) {
        const decrypted = decryptPersistSafe(safeEncrypted);
        if (!decrypted) {
            debug("readPersistFile: failed to decrypt", safeStorageFilePath);
            return undefined;
        }
        return decrypted;
    }

    const legacyEncrypted = await readFileIfExists(legacyFilePath);
    if (!legacyEncrypted) {
        return undefined;
    }

    const legacyDecrypted = decryptPersistLegacy(legacyEncrypted, prefix, legacyFilePath);
    if (!legacyDecrypted) {
        return undefined;
    }

    const migrated = encryptPersistSafe(legacyDecrypted);
    if (migrated) {
        try {
            await fs.promises.writeFile(safeStorageFilePath, migrated);
            debug("readPersistFile: migrated", legacyFilePath, "to", safeStorageFilePath);
        } catch (e) {
            debug("readPersistFile: migration write failed", safeStorageFilePath, e);
        }
    }
    return legacyDecrypted;
};

export const writePersistFile = async (legacyFilePath: string, prefix: string, plainText: string): Promise<void> => {

    const encrypted = encryptPersistSafe(plainText);
    if (encrypted) {
        await fs.promises.writeFile(getSafeStorageFilePath(legacyFilePath), encrypted);
        return;
    }
    // Fall back to legacy encryption when Safe Storage is unavailable,
    // so that persistence keeps working (e.g. Linux without a keyring).
    const legacyEncrypted = encryptPersistLegacy(plainText, prefix, legacyFilePath);
    if (!legacyEncrypted) {
        throw new Error(`encryptPersistLegacy???! ${prefix}`);
    }
    await fs.promises.writeFile(legacyFilePath, legacyEncrypted);
};
