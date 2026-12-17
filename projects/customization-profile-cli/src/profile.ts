import { createHash, createPrivateKey, createPublicKey, createSign, KeyObject, verify } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import * as fs from "node:fs/promises";
import { constants } from "node:fs";
import * as path from "node:path";
import { buffer } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { ZipFile } from "yazl";

import type { ICustomizationManifest, ICustomizationLink } from "readium-desktop/common/readium/customization/manifest";
import { profileContentHashAlgorithm } from "readium-desktop/common/readium/customization/profile.schema";
import {
    type IProfileResourceDigest, profileContentHash, profileEntryName, profileResourceDigest, profileSignatureAlgorithm,
    validateProfileManifest, verifyProfileArchive, withProfileArchive,
} from "readium-desktop/common/readium/customization/profileArchive";

function resourcePaths(manifest: ICustomizationManifest): string[] {
    const publications = (manifest.publications || []) as Array<{
        images?: ICustomizationLink[];
        links?: ICustomizationLink[];
    }>;
    const links = [
        ...(manifest.images || []),
        ...(manifest.links || []),
        ...publications.flatMap((publication) => [...(publication.images || []), ...(publication.links || [])]),
    ];
    const resources = new Set<string>();
    for (const link of links) {
        const href = link?.href;
        if (typeof href !== "string" || !href) {
            throw new Error("Every profile resource must have a nonempty href");
        }
        if (href.includes("\\") || href.includes("\0") || /^[a-z]:/i.test(href)) {
            throw new Error(`Invalid local resource path: ${href}`);
        }
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//") || href.startsWith("#")) {
            continue;
        }
        const normalized = path.posix.normalize(href);
        if (
            path.posix.isAbsolute(normalized) ||
            normalized === ".." ||
            normalized.startsWith("../") ||
            normalized === "." ||
            normalized === "manifest.json"
        ) {
            throw new Error(`Invalid local resource path: ${href}`);
        }
        resources.add(normalized);
    }
    return [...resources].sort();
}

function checkKey(key: KeyObject) {
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "secp521r1") {
        throw new Error("Expected an EC P-521 (secp521r1) PEM key");
    }
}

export async function readPublicKey(file: string) {
    const key = createPublicKey(await fs.readFile(file));
    checkKey(key);
    return key;
}

function checkResources(manifest: ICustomizationManifest, entries: ReadonlyMap<string, unknown>) {
    const missing = resourcePaths(manifest).filter((resource) => !entries.has(profileEntryName(resource)));
    if (missing.length) {
        throw new Error(`Missing local profile resources:\n${missing.join("\n")}`);
    }
}

export async function verifyProfile(input: string, publicKey: KeyObject, legacyInput?: string) {
    const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const { manifest, digests } = await verifyProfileArchive(input, publicPem);
    checkResources(manifest, digests);
    if (legacyInput) {
        await withProfileArchive(legacyInput, async (zip, entries) => {
            const root = entries.get("manifest.json");
            if (root.uncompressedSize > 16 * 1024 * 1024) throw new Error("Legacy manifest.json exceeds 16 MiB");
            const bytes = await buffer(await zip.openReadStreamPromise(root));
            if (crc32(bytes) !== root.crc32) throw new Error("Legacy manifest CRC32 mismatch");
            const { signature, ...payload } = JSON.parse(bytes.toString("utf8"));
            if (payload.contentHashAlgorithm !== undefined || typeof payload.contentHash !== "string" ||
                !/^[a-f0-9]{40}$/.test(payload.contentHash)) {
                throw new Error("Expected a legacy CRC32 profile companion");
            }
            if (signature?.algorithm !== profileSignatureAlgorithm || typeof signature.key !== "string" ||
                signature.key.trim() !== publicPem.trim() || typeof signature.value !== "string" ||
                !/^(?:[a-f0-9]{2})+$/i.test(signature.value) ||
                !verify("sha256", Buffer.from(JSON.stringify(payload)), publicKey, Buffer.from(signature.value, "hex"))) {
                throw new Error("Invalid legacy profile signature or public key");
            }
            const legacy = validateProfileManifest(payload);
            if (legacy.identifier !== manifest.identifier ||
                Date.parse(legacy.modified ?? legacy.created) !== Date.parse(manifest.modified ?? manifest.created) ||
                legacy.links?.find((link) => link.rel === "self")?.href !== manifest.links?.find((link) => link.rel === "self")?.href) {
                throw new Error("Profile companions must have the same identifier, timestamp and self URL");
            }
            checkResources(legacy, entries);

            const checksums: number[] = [];
            for (const entry of entries.values()) {
                if (entry === root) continue;
                await profileResourceDigest(await zip.openReadStreamPromise(entry), entry);
                checksums.push(entry.crc32);
            }
            if (hashChecksums(checksums) !== legacy.contentHash) throw new Error("Legacy profile contentHash mismatch");
        });
    }
    return manifest;
}

interface IResource {
    file: string;
    entry: string;
}

async function currentContentHash(resources: IResource[]) {
    const digests = new Map<string, IProfileResourceDigest>();
    for (const resource of resources) {
        if (digests.has(resource.entry)) {
            throw new Error(`Duplicate ZIP entry: ${resource.entry}`);
        }
        digests.set(resource.entry, await profileResourceDigest(createReadStream(resource.file)));
    }
    return profileContentHash(digests);
}

// v3.5.1 extractCrc32OnZip("profile") uses unpadded hexadecimal CRCs in ZIP order.
function hashChecksums(checksums: number[]) {
    const hash = createHash("sha1").update("|");
    for (const checksum of checksums) hash.update(checksum.toString(16) + "|");
    return hash.digest("hex");
}

async function legacyContentHash(resources: IResource[]) {
    const checksums: number[] = [];
    for (const resource of resources) {
        let checksum = 0;
        for await (const chunk of createReadStream(resource.file)) {
            checksum = crc32(chunk, checksum);
        }
        checksums.push(checksum);
    }
    return hashChecksums(checksums);
}

async function checkLegacyOutput(file: string, publicKey: KeyObject) {
    await withProfileArchive(file, async (zip, entries) => {
        const root = entries.get("manifest.json");
        const bytes = await buffer(await zip.openReadStreamPromise(root));
        const { signature, ...payload } = JSON.parse(bytes.toString("utf8"));
        if (crc32(bytes) !== root.crc32 ||
            !verify("SHA256", Buffer.from(JSON.stringify(payload)), publicKey, Buffer.from(signature.value, "hex"))) {
            throw new Error("Invalid legacy manifest signature or CRC32");
        }
        const checksums: number[] = [];
        for (const entry of entries.values()) {
            if (entry === root) continue;
            await profileResourceDigest(await zip.openReadStreamPromise(entry), entry);
            checksums.push(entry.crc32);
        }
        if (hashChecksums(checksums) !== payload.contentHash) {
            throw new Error("Legacy contentHash does not match archive resources");
        }
    });
}

export async function packProfile(
    input: string, output: string, privateKeyFile: string, publicKeyFile: string, legacy = false, selfUrl?: string,
) {
    const publicKey = await readPublicKey(publicKeyFile);
    const privateKey = createPrivateKey(await fs.readFile(privateKeyFile));
    checkKey(privateKey);
    const publicDer = publicKey.export({ type: "spki", format: "der" });
    const derivedDer = createPublicKey(privateKey).export({ type: "spki", format: "der" });
    if (!publicDer.equals(derivedDer)) {
        throw new Error("Private and public keys do not match");
    }

    const inputDirectory = await fs.realpath(input);
    const { signature: _signature, ...manifest } = validateProfileManifest(
        JSON.parse(await fs.readFile(path.join(inputDirectory, "manifest.json"), "utf8")),
    );
    if (selfUrl !== undefined) {
        const url = URL.parse(selfUrl);
        if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
            throw new Error("Invalid self URL. Use an HTTP(S) URL without credentials or a fragment.");
        }
        const links = manifest.links ?? [];
        const self = links.find((link) => link.rel === "self");
        manifest.links = links.filter((link) => link.rel !== "self");
        manifest.links.push({ properties: {}, ...self, rel: "self", href: url.href });
    }
    const resources: IResource[] = [];
    const missing: string[] = [];
    for (const entry of resourcePaths(manifest)) {
        const file = path.resolve(inputDirectory, ...entry.split("/"));
        let real: string;
        try {
            real = await fs.realpath(file);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                throw error;
            }
            missing.push(entry);
            continue;
        }
        const relative = path.relative(inputDirectory, real);
        if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
            throw new Error(`Resource resolves outside the profile directory: ${entry}`);
        }
        if (!(await fs.stat(real)).isFile()) {
            throw new Error(`Resource is not a regular file: ${entry}`);
        }
        resources.push({ file: real, entry: profileEntryName(entry) });
    }
    if (missing.length) {
        throw new Error(`Missing local profile resources:\n${missing.join("\n")}`);
    }

    const payload = {
        ...manifest,
        contentHashAlgorithm: legacy ? undefined : profileContentHashAlgorithm,
        contentHash: legacy ? await legacyContentHash(resources) : await currentContentHash(resources),
    } as const;
    const sign = createSign("SHA256");
    sign.update(JSON.stringify(payload));
    sign.end();
    const signedManifest = {
        ...payload,
        signature: {
            key: publicKey.export({ type: "spki", format: "pem" }).toString(),
            value: sign.sign(privateKey, "hex"),
            algorithm: profileSignatureAlgorithm,
        },
    };

    const outputFile = path.resolve(output);
    if (path.extname(outputFile).toLowerCase() !== ".thorium") {
        throw new Error("Output filename must have the .thorium extension");
    }
    const temporaryDirectory = await fs.mkdtemp(path.join(path.dirname(outputFile), ".thorium-profile-"));
    const temporaryFile = path.join(temporaryDirectory, "profile.thorium");
    try {
        const zip = new ZipFile();
        const stream = createWriteStream(temporaryFile, { flags: "wx" });
        zip.on("error", (error: Error) => stream.destroy(error));
        for (const resource of resources) {
            zip.addFile(resource.file, resource.entry);
        }
        zip.addBuffer(Buffer.from(JSON.stringify(signedManifest, undefined, 4)), "manifest.json");
        const completion = pipeline(zip.outputStream, stream);
        zip.end();
        await completion;
        if (legacy) {
            await checkLegacyOutput(temporaryFile, publicKey);
        } else {
            await verifyProfile(temporaryFile, publicKey);
        }
        await fs.copyFile(temporaryFile, outputFile, constants.COPYFILE_EXCL);
    } finally {
        await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
    return outputFile;
}
