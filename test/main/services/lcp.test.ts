import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";

let mockSafeStorageEncryptError: Error | undefined;
let mockSafeStorageDecryptError: Error | undefined;
let mockSafeStorageDecryptErrorCiphertext: string | undefined;

jest.mock("electron", () => ({
    app: {
        getPath: (): string => "",
    },
    dialog: {
        showOpenDialog: jest.fn(),
    },
    shell: {
        openExternal: jest.fn(),
    },
    safeStorage: {
        isAsyncEncryptionAvailable: async () => true,
        encryptStringAsync: async (plainText: string) => {
            if (mockSafeStorageEncryptError) {
                throw mockSafeStorageEncryptError;
            }
            return Buffer.from(plainText, "utf8");
        },
        decryptStringAsync: async (encrypted: Buffer) => {
            if (
                mockSafeStorageDecryptError
                && (!mockSafeStorageDecryptErrorCiphertext || encrypted.toString("utf8") === mockSafeStorageDecryptErrorCiphertext)
            ) {
                throw mockSafeStorageDecryptError;
            }
            return { result: encrypted.toString("utf8"), shouldReEncrypt: false };
        },
    },
}));

jest.mock("inversify", () => ({
    inject: () => (): void => undefined,
    injectable:
        () =>
        <T>(target: T): T =>
            target,
}));

let mockLcpHashesFilePath = "";

jest.mock("../../../src/main/di", () => ({
    diMainGet: jest.fn(),
    get lcpHashesFilePath() {
        return mockLcpHashesFilePath;
    },
}));

jest.mock("../../../src/main/redux/sagas/reader", () => ({
    RequesetToCloseAllReadersWithTheSamePubId: {},
}));

jest.mock("readium-desktop/main/converter/publication", () => ({
    PublicationViewConverter: class PublicationViewConverter {},
}));

jest.mock("readium-desktop/main/db/repository/publication", () => ({
    PublicationRepository: class PublicationRepository {},
}));

jest.mock("readium-desktop/main/storage/publication-storage", () => ({
    PublicationStorage: class PublicationStorage {},
}));

jest.mock("readium-desktop/main/network/http", () => ({
    httpGet: jest.fn(),
}));

jest.mock("readium-desktop/main/streamer/streamerNoHttp", () => ({
    streamerCachedPublication: jest.fn(),
}));

jest.mock("@r2-shared-js/parser/publication-parser", () => ({
    PublicationParsePromise: jest.fn(),
}));

import { LcpManager } from "readium-desktop/main/services/lcp";
import { httpGet } from "readium-desktop/main/network/http";
import { encryptPersistLegacy, getSafeStorageFilePath } from "readium-desktop/main/fs/persistCrypto";
import { streamerCachedPublication } from "readium-desktop/main/streamer/streamerNoHttp";
import { toSha256Hex } from "readium-desktop/utils/lcp";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

type TPublicationLink = {
    Hash?: string;
    Href?: string;
    Length?: number;
    Type?: string;
};

type TLcpPublicationLink = TPublicationLink & {
    HasRel: (rel: string) => boolean;
};

type TLcpManagerForPublicationArchiveReplacement = {
    replacePublicationArchiveIfLinkChanged: (
        publicationDocument: { customCover?: unknown; identifier: string; title?: string },
        previousLcp: { Links: TLcpPublicationLink[] },
        nextLcp: { Links: TLcpPublicationLink[] },
        nextLcpStr: string,
    ) => Promise<unknown>;
    rollbackPublicationFilesReplacement: (publicationFilesReplacement: unknown) => Promise<void>;
    publicationStorage: {
        getPublicationEpubPath: (identifier: string) => Promise<string>;
        replacePublicationFiles: ReturnType<typeof jest.fn>;
    };
    store: {
        getState: () => { i18n: { locale: string } };
    };
};

type TLcpSecrets = Record<string, { passphrase?: string; provider?: string }>;

type TLcpManagerForSecrets = {
    getAllSecrets: () => Promise<TLcpSecrets>;
    readAllSecrets: () => Promise<TLcpSecrets | undefined>;
    getSecrets: (doc: { identifier: string; lcp?: { provider?: string } }) => Promise<string[]>;
    persistSecrets: (allSecrets: TLcpSecrets) => Promise<void>;
    saveGenericSecret: (lcpHashedPassphrase: string) => Promise<void>;
    saveSecret: (
        doc: { identifier: string; lcp?: { provider?: string } },
        lcpHashedPassphrase: string,
    ) => Promise<void>;
    flushPendingSecrets: () => Promise<void>;
};

type TLcpManagerForUnlock = TLcpManagerForSecrets & {
    publicationStorage: {
        getPublicationEpubPath: (identifier: string) => Promise<string>;
    };
    publicationViewConverter: {
        unmarshallR2Publication: () => Promise<unknown>;
    };
    translator: {
        translate: (key: string) => string;
    };
    unlockPublication: (
        doc: { identifier: string; lcp?: { provider?: string } },
        passphrase: string | undefined,
    ) => Promise<string | number | null | undefined>;
};

const streamerCachedPublicationMock = streamerCachedPublication as jest.MockedFunction<
    typeof streamerCachedPublication
>;

const createUnlockManager = (
    publication: unknown,
    epubPath: string,
): TLcpManagerForUnlock =>
    Object.assign(Object.create(LcpManager.prototype) as TLcpManagerForUnlock, {
        publicationStorage: {
            getPublicationEpubPath: jest.fn(async () => epubPath),
        },
        publicationViewConverter: {
            unmarshallR2Publication: jest.fn(async () => publication),
        },
        translator: {
            translate: (key: string) => key,
        },
    });
type TLcpManagerForSecretAnalytics = {
    consumeDiscoveredPassphraseAnalytics: (
        publicationDocument: { identifier: string; lcp?: { provider?: string } },
        unlockPublicationRes: string | number | null | undefined,
    ) => "valid" | "invalid" | "discovered" | undefined;
    queueDiscoveredPassphraseAnalytics: (
        publicationDocument: { identifier: string; lcp?: { provider?: string } },
    ) => void;
};

const link = (partial: TPublicationLink): TPublicationLink => ({
    Href: "https://example.org/book.epub",
    ...partial,
});

const lcpPublicationLink = (partial: TPublicationLink): TLcpPublicationLink => ({
    ...link(partial),
    HasRel: (rel: string) => rel === "publication",
});

const resourceChanged = (
    previousLink: TPublicationLink | undefined,
    nextLink: TPublicationLink | undefined,
): boolean => {
    const manager = Object.create(LcpManager.prototype) as {
        lcpPublicationLinkResourceChanged: (
            previousLink: TPublicationLink | undefined,
            nextLink: TPublicationLink | undefined,
        ) => boolean;
    };

    return manager.lcpPublicationLinkResourceChanged(previousLink, nextLink);
};

const httpGetMock = httpGet as jest.MockedFunction<typeof httpGet>;

beforeEach(() => {
    jest.clearAllMocks();
    mockSafeStorageEncryptError = undefined;
    mockSafeStorageDecryptError = undefined;
    mockSafeStorageDecryptErrorCiphertext = undefined;
});

describe("LcpManager secrets", () => {
    it("returns an empty vault when the secrets file does not exist", async () => {
        jest.spyOn(fs.promises, "readFile").mockRejectedValue(
            Object.assign(new Error("missing vault"), { code: "ENOENT" }),
        );
        const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;

        await expect(manager.getAllSecrets()).resolves.toEqual({});
        await expect(manager.getSecrets({ identifier: "publication-1" })).resolves.toEqual([]);
    });

    it("uses provider and generic secrets when the publication has no saved passphrase", async () => {
        const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
        manager.getAllSecrets = jest.fn(async () => ({
            "publication-2": { passphrase: "provider-passphrase", provider: "provider-a" },
            "__THORIUM_LCP_GENERIC_SECRET__:generic-passphrase": { passphrase: "generic-passphrase" },
        }));

        await expect(manager.getSecrets({
            identifier: "publication-1",
            lcp: { provider: "provider-a" },
        })).resolves.toEqual(["provider-passphrase", "generic-passphrase"]);
    });

    it("returns publication, provider, then generic fallback secrets without duplicates", async () => {
        const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
        manager.getAllSecrets = jest.fn(async () => ({
            "publication-1": { passphrase: "publication-passphrase" },
            "publication-2": { passphrase: "provider-passphrase", provider: "provider-a" },
            "publication-3": { passphrase: "not-generic-no-provider" },
            "publication-4": { passphrase: "other-provider-passphrase", provider: "provider-b" },
            "__THORIUM_LCP_GENERIC_SECRET__:generic-passphrase": { passphrase: "generic-passphrase" },
            "__THORIUM_LCP_GENERIC_SECRET__:provider-passphrase": { passphrase: "provider-passphrase" },
        }));

        await expect(manager.getSecrets({
            identifier: "publication-1",
            lcp: {
                provider: "provider-a",
            },
        })).resolves.toEqual([
            "publication-passphrase",
            "provider-passphrase",
            "generic-passphrase",
        ]);
    });

    it("stores catalog passphrases once under a generic vault key", async () => {
        let persistedSecrets: TLcpSecrets = {
            "publication-1": { passphrase: "publication-passphrase", provider: "provider-a" },
        };

        const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
        manager.readAllSecrets = jest.fn(async () => persistedSecrets);
        manager.persistSecrets = jest.fn(async (allSecrets: TLcpSecrets) => {
            persistedSecrets = allSecrets;
        });

        await manager.saveGenericSecret("catalog-passphrase-hash");
        await manager.saveGenericSecret("catalog-passphrase-hash");

        expect(persistedSecrets["publication-1"]).toEqual({
            passphrase: "publication-passphrase",
            provider: "provider-a",
        });

        const genericEntries = Object.entries(persistedSecrets).filter(([id, val]) =>
            id.startsWith("__THORIUM_LCP_GENERIC_SECRET__:") &&
            val.passphrase === "catalog-passphrase-hash",
        );
        expect(genericEntries).toHaveLength(1);
        expect(genericEntries[0][1]).toEqual({ passphrase: "catalog-passphrase-hash" });
    });

    it("ignores an invalid vault entry instead of discarding the whole vault", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        fs.writeFileSync(safeFilePath, JSON.stringify({
            "publication-1": null,
            "publication-2": { passphrase: "valid-passphrase", provider: "provider-a" },
        }));

        try {
            const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
            await expect(manager.getSecrets({
                identifier: "publication-2",
                lcp: { provider: "provider-a" },
            })).resolves.toEqual(["valid-passphrase"]);
            expect(fs.existsSync(safeFilePath)).toBe(true);
            const quarantined = fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"));
            expect(quarantined).toHaveLength(0);
        } finally {
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("preserves persisted provider metadata when merging recovered in-memory secrets", async () => {
        let persistedSecrets: TLcpSecrets = {
            "publication-1": { passphrase: "old-passphrase", provider: "provider-a" },
        };
        let unreadable = true;
        const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
        manager.readAllSecrets = jest.fn(async () => unreadable ? undefined : persistedSecrets);
        manager.persistSecrets = jest.fn(async (allSecrets: TLcpSecrets) => {
            persistedSecrets = allSecrets;
        });

        await expect(manager.saveSecret({ identifier: "publication-1" }, "new-passphrase")).resolves.toBeUndefined();
        expect(persistedSecrets["publication-1"]).toEqual({
            passphrase: "old-passphrase",
            provider: "provider-a",
        });

        unreadable = false;
        await expect(manager.getAllSecrets()).resolves.toEqual({
            "publication-1": { passphrase: "new-passphrase", provider: "provider-a" },
        });
        expect(persistedSecrets["publication-1"]).toEqual({
            passphrase: "new-passphrase",
            provider: "provider-a",
        });
    });

    it("does not overwrite an unreadable vault when saving secrets", async () => {
        const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
        manager.readAllSecrets = jest.fn(async () => undefined);
        const persistSecrets = jest.fn(async (_allSecrets: TLcpSecrets) => undefined);
        manager.persistSecrets = persistSecrets;

        await expect(manager.saveGenericSecret("catalog-passphrase-hash")).resolves.toBeUndefined();
        await expect(
            manager.saveSecret({ identifier: "publication-1" }, "publication-passphrase-hash"),
        ).resolves.toBeUndefined();
        expect(persistSecrets).not.toHaveBeenCalled();
        await expect(manager.getSecrets({ identifier: "publication-1" })).resolves.toContain("publication-passphrase-hash");
        await expect(manager.getSecrets({ identifier: "publication-other" })).resolves.toContain("catalog-passphrase-hash");
    });

    it("reports pending persistence failures when flushing while keeping the memory fallback", async () => {
        const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
        manager.readAllSecrets = jest.fn(async () => ({}));
        manager.persistSecrets = jest.fn(async () => {
            throw new Error("disk full");
        });

        await expect(manager.saveSecret({ identifier: "publication-1" }, "passphrase-hash")).resolves.toBeUndefined();
        await expect(manager.flushPendingSecrets()).rejects.toThrow("disk full");
        await expect(manager.getSecrets({ identifier: "publication-1" })).resolves.toContain("passphrase-hash");
    });

    it("reports an unreadable vault when flushing pending secrets", async () => {
        const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
        manager.readAllSecrets = jest.fn(async () => undefined);
        const persistSecrets = jest.fn(async (_allSecrets: TLcpSecrets) => undefined);
        manager.persistSecrets = persistSecrets;

        await expect(manager.saveSecret({ identifier: "publication-1" }, "passphrase-hash")).resolves.toBeUndefined();
        await expect(manager.flushPendingSecrets()).rejects.toThrow("unreadable");
        expect(persistSecrets).not.toHaveBeenCalled();
    });

    it("quarantines a corrupt safe vault and persists a fresh one", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        const corruptData = Buffer.from("not-json");
        fs.writeFileSync(safeFilePath, corruptData);

        try {
            const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
            await manager.saveSecret({ identifier: "publication-1" }, "passphrase-hash");

            await expect(manager.getSecrets({ identifier: "publication-1" })).resolves.toContain("passphrase-hash");
            const quarantined = fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"));
            expect(quarantined).toHaveLength(1);
            expect(fs.readFileSync(path.join(tempDir, quarantined[0]))).toEqual(corruptData);
            const persisted = JSON.parse(fs.readFileSync(safeFilePath, "utf8"));
            expect(persisted["publication-1"]).toEqual({ passphrase: "passphrase-hash" });
        } finally {
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("quarantines a safe vault when decryptStringAsync rejects with a decryption error", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        fs.writeFileSync(safeFilePath, "corrupted");
        mockSafeStorageDecryptError = new Error(
            "Error while decrypting the ciphertext provided to safeStorage.decryptStringAsync.",
        );
        mockSafeStorageDecryptErrorCiphertext = "corrupted";

        try {
            const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
            await expect(manager.getAllSecrets()).resolves.toEqual({});
            expect(fs.existsSync(safeFilePath)).toBe(false);
            const quarantined = fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"));
            expect(quarantined).toHaveLength(1);
            expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("corrupted");

            await manager.saveSecret({ identifier: "publication-1" }, "passphrase-hash");
            await expect(manager.getAllSecrets()).resolves.toEqual({
                "publication-1": { passphrase: "passphrase-hash" },
            });
        } finally {
            mockSafeStorageDecryptError = undefined;
            mockSafeStorageDecryptErrorCiphertext = undefined;
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("backs up a legacy vault truncated at a block boundary instead of migrating it", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        const legacyData = JSON.stringify({
            "publication-1": { passphrase: "passphrase-hash" },
        });
        const legacyEncrypted = encryptPersistLegacy(
            legacyData,
            "CONFIGREPOSITORY_LCP_SECRETS",
            mockLcpHashesFilePath,
        );
        const truncated = legacyEncrypted.slice(0, legacyEncrypted.length - 16);
        fs.writeFileSync(mockLcpHashesFilePath, truncated);

        try {
            const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
            await expect(manager.getAllSecrets()).resolves.toEqual({});
            expect(fs.existsSync(safeFilePath)).toBe(false);
            expect(fs.existsSync(mockLcpHashesFilePath)).toBe(false);
            expect(fs.readFileSync(`${mockLcpHashesFilePath}.backup`)).toEqual(truncated);
            expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);
        } finally {
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("migrates a legacy vault to safe storage and keeps the legacy file on first read", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        const expectedSecrets = {
            "publication-1": { passphrase: "passphrase-hash", provider: "provider-a" },
            "__THORIUM_LCP_GENERIC_SECRET__:generic-hash": { passphrase: "generic-hash" },
        };
        const legacyData = JSON.stringify(expectedSecrets);
        const legacyEncrypted = encryptPersistLegacy(
            legacyData,
            "CONFIGREPOSITORY_LCP_SECRETS",
            mockLcpHashesFilePath,
        );
        fs.writeFileSync(mockLcpHashesFilePath, legacyEncrypted);

        try {
            const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
            await expect(manager.getAllSecrets()).resolves.toEqual(expectedSecrets);
            expect(fs.readFileSync(mockLcpHashesFilePath)).toEqual(legacyEncrypted);
            expect(fs.existsSync(`${mockLcpHashesFilePath}.backup`)).toBe(false);
            expect(fs.readFileSync(safeFilePath, "utf8")).toBe(legacyData);

            const reopenedManager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
            await expect(reopenedManager.getAllSecrets()).resolves.toEqual(expectedSecrets);
        } finally {
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("backs up a legacy vault whose JSON root is not an object instead of migrating it", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        const legacyData = JSON.stringify([]);
        const legacyEncrypted = encryptPersistLegacy(
            legacyData,
            "CONFIGREPOSITORY_LCP_SECRETS",
            mockLcpHashesFilePath,
        );
        fs.writeFileSync(mockLcpHashesFilePath, legacyEncrypted);

        try {
            const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
            await expect(manager.getAllSecrets()).resolves.toEqual({});
            expect(fs.existsSync(safeFilePath)).toBe(false);
            expect(fs.existsSync(mockLcpHashesFilePath)).toBe(false);
            expect(fs.readFileSync(`${mockLcpHashesFilePath}.backup`)).toEqual(legacyEncrypted);
            expect(fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"))).toHaveLength(0);

            await manager.saveSecret({ identifier: "publication-1" }, "passphrase-hash");
            await expect(manager.getAllSecrets()).resolves.toEqual({
                "publication-1": { passphrase: "passphrase-hash" },
            });
        } finally {
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("serves previously loaded secrets from memory while the vault is temporarily unreadable", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        const expectedSecrets = {
            "publication-1": { passphrase: "passphrase-hash", provider: "provider-a" },
        };
        fs.writeFileSync(safeFilePath, JSON.stringify(expectedSecrets));

        try {
            const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
            await expect(manager.getAllSecrets()).resolves.toEqual(expectedSecrets);

            mockSafeStorageDecryptError = new Error(
                "safeStorage.decryptStringAsync is temporarily unavailable. Please try again.",
            );
            await expect(manager.getAllSecrets()).resolves.toEqual(expectedSecrets);
            await expect(manager.getSecrets({
                identifier: "publication-1",
                lcp: { provider: "provider-a" },
            })).resolves.toContain("passphrase-hash");
        } finally {
            mockSafeStorageDecryptError = undefined;
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("quarantines a safe vault whose JSON root is not an object and persists a fresh one", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        fs.writeFileSync(safeFilePath, JSON.stringify(null));

        try {
            const manager = Object.create(LcpManager.prototype) as TLcpManagerForSecrets;
            await expect(manager.getAllSecrets()).resolves.toEqual({});
            expect(fs.existsSync(safeFilePath)).toBe(false);
            const quarantined = fs.readdirSync(tempDir).filter((name) => name.endsWith(".corrupt"));
            expect(quarantined).toHaveLength(1);
            expect(fs.readFileSync(path.join(tempDir, quarantined[0]), "utf8")).toBe("null");

            await manager.saveSecret({ identifier: "publication-1" }, "passphrase-hash");
            await expect(manager.getAllSecrets()).resolves.toEqual({
                "publication-1": { passphrase: "passphrase-hash" },
            });
        } finally {
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });
});

describe("LcpManager unlock persistence", () => {
    const publicationDocument = { identifier: "publication-1" };

    const createPublication = (tryUserKeys: (passes: string[]) => Promise<void>) => ({
        LCP: {
            isNativeNodePlugin: () => true,
            tryUserKeys,
        },
    });

    it("persists an unlocked passphrase so a later open can unlock from the vault", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        const tryUserKeys = jest.fn(async (_passes: string[]) => undefined);
        const publication = createPublication(tryUserKeys);
        streamerCachedPublicationMock.mockReturnValue(
            publication as unknown as ReturnType<typeof streamerCachedPublication>,
        );

        try {
            const manager = createUnlockManager(publication, path.join(tempDir, "publication-1.epub"));
            await expect(manager.unlockPublication(publicationDocument, "my-passphrase")).resolves.toBeUndefined();
            const passphraseHash = toSha256Hex("my-passphrase");
            expect(tryUserKeys).toHaveBeenCalledWith([passphraseHash]);
            expect(JSON.parse(fs.readFileSync(safeFilePath, "utf8"))["publication-1"]).toEqual({
                passphrase: passphraseHash,
            });

            tryUserKeys.mockClear();
            const reopenedManager = createUnlockManager(publication, path.join(tempDir, "publication-1.epub"));
            await expect(reopenedManager.unlockPublication(publicationDocument, undefined)).resolves.toBeUndefined();
            expect(tryUserKeys).toHaveBeenCalledWith([passphraseHash]);
        } finally {
            streamerCachedPublicationMock.mockReset();
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("keeps an unlocked passphrase in memory when the vault is unreadable so a later open succeeds", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        fs.writeFileSync(safeFilePath, "{}");
        const tryUserKeys = jest.fn(async (_passes: string[]) => undefined);
        const publication = createPublication(tryUserKeys);
        streamerCachedPublicationMock.mockReturnValue(
            publication as unknown as ReturnType<typeof streamerCachedPublication>,
        );
        mockSafeStorageDecryptError = Object.assign(new Error("resource busy"), { code: "EBUSY" });

        try {
            const manager = createUnlockManager(publication, path.join(tempDir, "publication-1.epub"));
            await expect(manager.unlockPublication(publicationDocument, "my-passphrase")).resolves.toBeUndefined();
            const passphraseHash = toSha256Hex("my-passphrase");
            expect(tryUserKeys).toHaveBeenCalledWith([passphraseHash]);
            expect(fs.readFileSync(safeFilePath, "utf8")).toBe("{}");

            mockSafeStorageDecryptError = undefined;
            tryUserKeys.mockClear();
            await expect(manager.unlockPublication(publicationDocument, undefined)).resolves.toBeUndefined();
            expect(tryUserKeys).toHaveBeenCalledWith([passphraseHash]);
            expect(JSON.parse(fs.readFileSync(safeFilePath, "utf8"))["publication-1"]).toEqual({
                passphrase: passphraseHash,
            });
        } finally {
            streamerCachedPublicationMock.mockReset();
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("retains an unlocked passphrase in a pending sidecar and recovers it after a restart", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        const sidecarSafeFilePath = getSafeStorageFilePath(`${mockLcpHashesFilePath}.pending`);
        fs.writeFileSync(safeFilePath, "{}");
        const tryUserKeys = jest.fn(async (_passes: string[]) => undefined);
        const publication = createPublication(tryUserKeys);
        streamerCachedPublicationMock.mockReturnValue(
            publication as unknown as ReturnType<typeof streamerCachedPublication>,
        );
        mockSafeStorageDecryptError = Object.assign(new Error("resource busy"), { code: "EBUSY" });

        try {
            const firstManager = createUnlockManager(publication, path.join(tempDir, "publication-1.epub"));
            await expect(firstManager.unlockPublication(publicationDocument, "my-passphrase")).resolves.toBeUndefined();
            const passphraseHash = toSha256Hex("my-passphrase");
            expect(fs.existsSync(sidecarSafeFilePath)).toBe(true);
            expect(fs.readFileSync(safeFilePath, "utf8")).toBe("{}");

            mockSafeStorageDecryptError = undefined;
            tryUserKeys.mockClear();
            const restartedManager = createUnlockManager(publication, path.join(tempDir, "publication-1.epub"));
            await expect(restartedManager.unlockPublication(publicationDocument, undefined)).resolves.toBeUndefined();
            expect(tryUserKeys).toHaveBeenCalledWith([passphraseHash]);
            expect(fs.existsSync(sidecarSafeFilePath)).toBe(false);
            expect(JSON.parse(fs.readFileSync(safeFilePath, "utf8"))["publication-1"]).toEqual({
                passphrase: passphraseHash,
            });
        } finally {
            streamerCachedPublicationMock.mockReset();
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("falls back to the legacy vault when Safe Storage encryption fails so a later open succeeds", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        fs.writeFileSync(safeFilePath, "{}");
        const tryUserKeys = jest.fn(async (_passes: string[]) => undefined);
        const publication = createPublication(tryUserKeys);
        streamerCachedPublicationMock.mockReturnValue(
            publication as unknown as ReturnType<typeof streamerCachedPublication>,
        );
        mockSafeStorageEncryptError = new Error("encryption failed");

        try {
            const manager = createUnlockManager(publication, path.join(tempDir, "publication-1.epub"));
            await expect(manager.unlockPublication(publicationDocument, "my-passphrase")).resolves.toBeUndefined();
            const passphraseHash = toSha256Hex("my-passphrase");
            expect(tryUserKeys).toHaveBeenCalledWith([passphraseHash]);
            expect(fs.existsSync(safeFilePath)).toBe(false);
            expect(fs.existsSync(mockLcpHashesFilePath)).toBe(true);

            mockSafeStorageEncryptError = undefined;
            tryUserKeys.mockClear();
            await expect(manager.unlockPublication(publicationDocument, undefined)).resolves.toBeUndefined();
            expect(tryUserKeys).toHaveBeenCalledWith([passphraseHash]);
            expect(JSON.parse(fs.readFileSync(safeFilePath, "utf8"))["publication-1"]).toEqual({
                passphrase: passphraseHash,
            });
        } finally {
            streamerCachedPublicationMock.mockReset();
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("keeps an unlocked passphrase in memory when writing the vault fails so a later open succeeds", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        fs.writeFileSync(safeFilePath, "{}");
        const tryUserKeys = jest.fn(async (_passes: string[]) => undefined);
        const publication = createPublication(tryUserKeys);
        streamerCachedPublicationMock.mockReturnValue(
            publication as unknown as ReturnType<typeof streamerCachedPublication>,
        );

        try {
            const manager = createUnlockManager(publication, path.join(tempDir, "publication-1.epub"));
            const passphraseHash = toSha256Hex("my-passphrase");
            const renameSpy = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("rename failed"));
            try {
                await expect(manager.unlockPublication(publicationDocument, "my-passphrase")).resolves.toBeUndefined();
            } finally {
                renameSpy.mockRestore();
            }
            expect(tryUserKeys).toHaveBeenCalledWith([passphraseHash]);
            expect(fs.readFileSync(safeFilePath, "utf8")).toBe("{}");
            expect(fs.readdirSync(tempDir)).toEqual(["lcp_hashes.safe.json"]);

            tryUserKeys.mockClear();
            await expect(manager.unlockPublication(publicationDocument, undefined)).resolves.toBeUndefined();
            expect(tryUserKeys).toHaveBeenCalledWith([passphraseHash]);
            expect(JSON.parse(fs.readFileSync(safeFilePath, "utf8"))["publication-1"]).toEqual({
                passphrase: passphraseHash,
            });
        } finally {
            streamerCachedPublicationMock.mockReset();
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });

    it("does not save a passphrase when unlockPublication rejects the key", async () => {
        const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-lcp-vault-"));
        mockLcpHashesFilePath = path.join(tempDir, "lcp_hashes.json");
        const safeFilePath = getSafeStorageFilePath(mockLcpHashesFilePath);
        const tryUserKeys = jest.fn(async (_passes: string[]) => {
            throw 1;
        });
        const publication = createPublication(tryUserKeys);
        streamerCachedPublicationMock.mockReturnValue(
            publication as unknown as ReturnType<typeof streamerCachedPublication>,
        );

        try {
            const manager = createUnlockManager(publication, path.join(tempDir, "publication-1.epub"));
            await expect(manager.unlockPublication(publicationDocument, "wrong-passphrase")).resolves.toBe(1);
            expect(fs.existsSync(safeFilePath)).toBe(false);
            expect(fs.existsSync(mockLcpHashesFilePath)).toBe(false);

            tryUserKeys.mockClear();
            await expect(manager.unlockPublication(publicationDocument, undefined)).resolves.toBeNull();
            expect(tryUserKeys).not.toHaveBeenCalled();
        } finally {
            streamerCachedPublicationMock.mockReset();
            mockLcpHashesFilePath = "";
            fs.rmSync(tempDir, { recursive: true, force: true });
        }
    });
});

afterEach(() => {
    jest.restoreAllMocks();
});

const secretAnalyticsManager = (): TLcpManagerForSecretAnalytics =>
    new LcpManager() as unknown as TLcpManagerForSecretAnalytics;

describe("LcpManager.lcpPublicationLinkResourceChanged", () => {
    it("detects changed publication link hash", () => {
        expect(resourceChanged(link({ Hash: "a".repeat(64) }), link({ Hash: "b".repeat(64) }))).toBe(true);
    });

    it("detects changed publication link length", () => {
        expect(resourceChanged(link({ Length: 10 }), link({ Length: 20 }))).toBe(true);
    });

    it("ignores changed publication link URL", () => {
        expect(
            resourceChanged(
                link({ Href: "https://example.org/book.epub" }),
                link({ Href: "https://cdn.example.org/book.epub" }),
            ),
        ).toBe(false);
    });

    it("ignores unchanged publication resource metadata", () => {
        expect(
            resourceChanged(
                link({
                    Hash: "a".repeat(64),
                    Length: 10,
                }),
                link({
                    Hash: "a".repeat(64),
                    Length: 10,
                }),
            ),
        ).toBe(false);
    });

    it("does not treat missing previous link as replaceable", () => {
        expect(resourceChanged(undefined, link({ Href: "https://cdn.example.org/book.epub" }))).toBe(false);
    });
});

describe("LcpManager cached passphrase analytics", () => {
    it("consumes a queued discovered passphrase event once after a successful check", () => {
        const manager = secretAnalyticsManager();
        const publicationDocument = {
            identifier: "publication-1",
        };

        manager.queueDiscoveredPassphraseAnalytics(publicationDocument);

        expect(manager.consumeDiscoveredPassphraseAnalytics(publicationDocument, undefined)).toBe("discovered");
        expect(manager.consumeDiscoveredPassphraseAnalytics(publicationDocument, undefined)).toBeUndefined();
    });

    it("does not report unqueued cached passphrase checks", () => {
        const manager = secretAnalyticsManager();
        const publicationDocument = {
            identifier: "publication-1",
        };

        expect(manager.consumeDiscoveredPassphraseAnalytics(
            publicationDocument,
            undefined,
        )).toBeUndefined();
    });

    it("reports a queued discovered passphrase as invalid after a failed check", () => {
        const manager = secretAnalyticsManager();
        const publicationDocument = {
            identifier: "publication-1",
        };

        manager.queueDiscoveredPassphraseAnalytics(publicationDocument);

        expect(manager.consumeDiscoveredPassphraseAnalytics(publicationDocument, 141)).toBe("invalid");
    });

    it("clears queued discovered analytics when no secret was checked", () => {
        const manager = secretAnalyticsManager();
        const publicationDocument = {
            identifier: "publication-1",
        };

        manager.queueDiscoveredPassphraseAnalytics(publicationDocument);

        expect(manager.consumeDiscoveredPassphraseAnalytics(publicationDocument, null)).toBeUndefined();
        expect(manager.consumeDiscoveredPassphraseAnalytics(publicationDocument, undefined)).toBeUndefined();
    });

    it("does not consume a queued discovered passphrase for another publication", () => {
        const manager = secretAnalyticsManager();

        manager.queueDiscoveredPassphraseAnalytics({
            identifier: "publication-1",
        });

        expect(manager.consumeDiscoveredPassphraseAnalytics(
            {
                identifier: "publication-2",
            },
            undefined,
        )).toBeUndefined();
    });
});

describe("LcpManager.replacePublicationArchiveIfLinkChanged", () => {
    it("runs rollback guard and does not stage file replacement when the archive HTTP download fails", async () => {
        httpGetMock.mockResolvedValue({
            body: undefined,
            contentType: undefined,
            isFailure: true,
            isSuccess: false,
            statusCode: 503,
            statusMessage: "Service Unavailable",
            url: "https://cdn.example.org/book.epub",
        });

        const replacePublicationFiles = jest.fn();
        const manager = Object.create(LcpManager.prototype) as TLcpManagerForPublicationArchiveReplacement;
        manager.publicationStorage = {
            getPublicationEpubPath: jest.fn(async () => "C:\\books\\current.epub"),
            replacePublicationFiles,
        };
        manager.store = {
            getState: () => ({
                i18n: {
                    locale: "en",
                },
            }),
        };
        const rollbackSpy = jest.spyOn(manager, "rollbackPublicationFilesReplacement");

        await expect(
            manager.replacePublicationArchiveIfLinkChanged(
                {
                    identifier: "publication-1",
                    title: "Existing publication",
                },
                {
                    Links: [
                        lcpPublicationLink({
                            Hash: "a".repeat(64),
                        }),
                    ],
                },
                {
                    Links: [
                        lcpPublicationLink({
                            Hash: "b".repeat(64),
                            Href: "https://cdn.example.org/book.epub",
                        }),
                    ],
                },
                "{}",
            ),
        ).rejects.toThrow("LCP publication download failed: Service Unavailable (503)");

        expect(replacePublicationFiles).not.toHaveBeenCalled();
        expect(rollbackSpy).toHaveBeenCalledWith(undefined);
        expect(httpGetMock).toHaveBeenCalledWith(
            "https://cdn.example.org/book.epub",
            expect.objectContaining({
                abortController: expect.any(AbortController),
                signal: expect.any(AbortSignal),
            }),
            undefined,
            "en",
        );
    });
});


describe("LCP operation error notifications", () => {
    it.each([
        ["renewPublicationLicense", "renew", "lsdRenew"],
        ["returnPublication", "return", "lsdReturn"],
    ] as const)("reports one failure and releases the file lock for %s", async (method, rel, request) => {
        const dispatch = jest.fn();
        const document = { identifier: "publication-1" };
        const publication = { LCP: { LSD: { Links: [{ HasRel: (value: string) => value === rel, Type: "application/vnd.readium.license.status.v1.0+json" }] } } };
        const manager = Object.assign(Object.create(LcpManager.prototype) as object, {
            store: { getState: () => ({ lcp: { publicationFileLocks: {} } }), dispatch },
            translator: { translate: (key: string) => key },
            publicationViewConverter: { unmarshallR2Publication: async () => publication },
            checkPublicationLicenseUpdate_: async () => ({ publicationDocument: document, r2Publication: publication }),
            lsdManager: { [request]: async () => { throw new Error("Service unavailable"); } },
        }) as unknown as LcpManager;

        await expect(manager[method](document as Parameters<LcpManager[typeof method]>[0])).resolves.toBe(document);
        const toasts = dispatch.mock.calls.map(([action]) => action as { type: string; payload: { type?: string } })
            .filter((action) => action.type === "TOAST_OPEN_REQUEST");
        expect(toasts).toHaveLength(1);
        expect(toasts[0].payload.type).toBe("toast-error");
        expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ payload: { publicationFileLocks: { "publication-1": false } } }));
    });
});


describe("LCP persistence notifications", () => {
    it.each([
        ["renewPublicationLicense", "renew", "lsdRenew"],
        ["returnPublication", "return", "lsdReturn"],
    ] as const)("does not report success before %s persists its update", async (method, rel, request) => {
        const dispatch = jest.fn();
        const failure = new Error("Disk full");
        const document = { identifier: "publication-1" };
        const status = { Links: [{ HasRel: (value: string) => value === rel, Type: "application/vnd.readium.license.status.v1.0+json" }] };
        const publication = { LCP: { LSD: status } };
        const rollback = jest.fn(async (): Promise<void> => undefined);
        const manager = Object.assign(Object.create(LcpManager.prototype) as object, {
            store: { getState: () => ({ lcp: { publicationFileLocks: {} } }), dispatch },
            translator: { translate: (key: string) => key },
            publicationViewConverter: { unmarshallR2Publication: async () => publication },
            checkPublicationLicenseUpdate_: async () => ({ publicationDocument: document, r2Publication: publication }),
            lsdManager: { [request]: async () => status },
            processStatusDocument: async () => ({ r2Publication: publication }),
            publicationStorage: { getPublicationEpubPath: async () => "book.epub" },
            updateDocumentLcp: async (): Promise<void> => undefined,
            publicationRepository: { save: async () => { throw failure; } },
            rollbackPublicationFilesReplacement: rollback,
        }) as unknown as LcpManager;
        await expect(manager[method](document as Parameters<LcpManager[typeof method]>[0])).rejects.toBe(failure);
        expect(dispatch.mock.calls.map(([action]) => (action as { type: string }).type)).not.toContain("TOAST_OPEN_REQUEST");
        expect(rollback).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ payload: { publicationFileLocks: { "publication-1": false } } }));
    });
});
