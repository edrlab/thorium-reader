// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END=

import { createHash } from "node:crypto";
import { constants as osConstants } from "node:os";
import { pipeline } from "node:stream/promises";
import { isDeepStrictEqual } from "node:util";
import debug_ from "debug";
import {
    type IProfileResourceDigest, type IProfileVerificationOptions, profileContentHash, profileEntryName, verifyProfileArchive, withProfileArchive,
} from "readium-desktop/common/readium/customization/profileArchive";
import * as path from "node:path";
import * as fs from "node:fs";
import {
    ICustomizationProfileError, ICustomizationProfileProvisioned, ICustomizationProfileProvisionedWithError,
} from "readium-desktop/common/redux/states/customization";
import { _CUSTOMIZATION_PROFILE_PUB_KEY } from "readium-desktop/preprocessor-directives";
import type { ICustomizationLink, ICustomizationManifestColor } from "readium-desktop/common/readium/customization/manifest";
import { parseProfileAssetUrl, profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import { diMainGet } from "../di";
import { TaJsonDeserialize } from "@r2-lcp-js/serializable";
import { OPDSPublication } from "@r2-opds-js/opds/opds2/opds2-publication";
import { EXT_THORIUM } from "readium-desktop/common/extension";
import { USER_DATA_FOLDER } from "readium-desktop/common/constant";
import { JsonStringifySortedKeys } from "readium-desktop/common/utils/json";
import { isProfileDirectory } from "./filesystem";

export { isProfileDirectory };

// Logger
const debug = debug_("readium-desktop:main#utils/customization/provisioning");

export const PROFILE_STAGE_LIMIT_MS = 10 * 60_000;

export const customizationWellKnownFolder = path.join(
    USER_DATA_FOLDER,
    "custom-profiles",
);
try {
    if (!fs.existsSync(customizationWellKnownFolder)) {
        fs.mkdirSync(customizationWellKnownFolder);
        debug(`Customization well-known folder created \"${customizationWellKnownFolder}\"`);
    }
} catch (e) {
    debug("ERROR!!: Customization well-known folder not created", e);
}

// Only this process-local map can authenticate an asset. Copies on OPDS links are metadata for bookshelf matching.
const verifiedArchives = new WeakMap<ICustomizationProfileProvisioned, {
    digests: ReadonlyMap<string, IProfileResourceDigest>;
    content: string;
}>();
interface IFileRevision {
    identity: string;
    changed: bigint;
}

// Only a completed read can establish that a rejected file is safe to ignore during deletion.
const fileRevisions = new WeakMap<ICustomizationProfileProvisionedWithError, IFileRevision>();
let rejectedArchives = new Map<string, ICustomizationProfileError>();

function fileRevision(stat: fs.BigIntStats): IFileRevision | undefined {
    return stat?.isFile() ? { identity: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}`, changed: stat.ctimeNs } : undefined;
}

function currentRevision(profile: ICustomizationProfileProvisionedWithError) {
    if (!isProfileDirectory(customizationWellKnownFolder)) return undefined;
    return fileRevision(fs.lstatSync(
        path.join(customizationWellKnownFolder, profile.fileName), { bigint: true, throwIfNoEntry: false },
    ));
}

export function isProfileFileCurrent(profile: ICustomizationProfileProvisionedWithError): boolean {
    const revision = fileRevisions.get(profile);
    return revision !== undefined && isDeepStrictEqual(revision, currentRevision(profile));
}

// Renaming a file or removing one of its hard links can advance ctime.
// Only retain verification when the underlying file, size and mtime still match.
export function refreshProfileFileRevision(profile: ICustomizationProfileProvisioned): boolean {
    const revision = currentRevision(profile);
    if (!revision || revision.identity !== fileRevisions.get(profile)?.identity) return false;
    fileRevisions.set(profile, revision);
    return true;
}

export function sameVerifiedArchive(a: ICustomizationProfileProvisioned, b: ICustomizationProfileProvisioned): boolean {
    return verifiedArchives.has(a) && isDeepStrictEqual(fileRevisions.get(a), fileRevisions.get(b)) &&
        isDeepStrictEqual(verifiedArchives.get(a), verifiedArchives.get(b));
}

export function resolveProfileAsset(url: string, profiles: readonly ICustomizationProfileProvisioned[]) {
    const request = parseProfileAssetUrl(url);
    if (!request) return undefined;
    const profile = profiles.find(({ id, revision }) => id === request.id && revision === request.revision);
    return { ...request, profile };
}

export function getVerifiedProfileAssetSize(profile: ICustomizationProfileProvisioned, pathInZip: string): number | undefined {
    return verifiedArchives.get(profile)?.digests.get(profileEntryName(pathInZip))?.size;
}

export function getVerifiedProfileAssetDigest(profile: ICustomizationProfileProvisioned, pathInZip: string): string | undefined {
    return verifiedArchives.get(profile)?.digests.get(profileEntryName(pathInZip))?.digest.toString("hex");
}

export async function readProfileAsset(profile: ICustomizationProfileProvisioned, pathInZip: string, destination?: string) {
    const name = profileEntryName(pathInZip);
    const expected = verifiedArchives.get(profile)?.digests.get(name);
    if (!expected) {
        throw new Error("Unverified profile entry");
    }
    if (!isProfileFileCurrent(profile)) throw new Error("Profile archive has changed since verification");
    return withProfileArchive(path.join(customizationWellKnownFolder, profile.fileName), async (zip, entries) => {
        const entry = entries.get(name);
        if (!entry || entry.uncompressedSize !== expected.size) {
            throw new Error("Missing or changed profile entry");
        }
        async function* checkedChunks() {
            const stream = await zip.openReadStreamPromise(entry);
            const hash = createHash("sha256");
            for await (const chunk of stream) {
                hash.update(chunk);
                yield chunk as Buffer;
            }
            if (!hash.digest().equals(expected.digest)) {
                throw new Error("Profile entry has changed since verification");
            }
        }

        if (!destination) {
            // Use the size verified during provisioning to avoid retaining chunks and copying them into a second buffer.
            const bytes = Buffer.alloc(expected.size);
            let offset = 0;
            for await (const chunk of checkedChunks()) {
                bytes.set(chunk, offset);
                offset += chunk.length;
            }
            if (offset !== expected.size) {
                throw new Error("Unexpected profile resource size");
            }
            return bytes;
        }

        // Bundled publications can be large. Only hand off the temporary file after verification.
        const file = await fs.promises.open(destination, "wx");
        try {
            await pipeline(checkedChunks(), file.createWriteStream());
        } catch (error) {
            await file.close();
            await fs.promises.unlink(destination);
            throw error;
        }
        return undefined;
    });
}

export function compareProfileVersion(installed: ICustomizationProfileProvisioned | undefined, candidate: ICustomizationProfileProvisioned) {
    if (!installed || candidate.version > installed.version) return "install";
    if (candidate.version < installed.version) return "older";
    const content = verifiedArchives.get(installed)?.content;
    return content && content === verifiedArchives.get(candidate)?.content ? "identical" : "conflict";
}

export function selectProfileVersion(
    profiles: ICustomizationProfileProvisioned[], candidate: ICustomizationProfileProvisioned,
): [ICustomizationProfileProvisioned[], ICustomizationProfileProvisioned?] {
    const installed = profiles.find(({ id }) => id === candidate.id);
    if (compareProfileVersion(installed, candidate) !== "install") return [profiles, candidate];
    const selected = profiles.filter(({ id }) => id !== candidate.id);
    selected.push(candidate);
    return [selected.sort((a, b) => a.id.localeCompare(b.id)), installed];
}

const abandonedTransfer = /^(?:[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}|[\w-]{21}_(?:import|update))\.part$/i;

export type ProfileScan = [ICustomizationProfileProvisioned[], ICustomizationProfileProvisionedWithError[]];

export function isProfileScanCurrent([selected, rejected]: ProfileScan): boolean {
    if (!isProfileDirectory(customizationWellKnownFolder)) return false;
    // Stat alone cannot distinguish the two spellings of a case-only rename.
    const names = new Set(fs.readdirSync(customizationWellKnownFolder, { withFileTypes: true })
        .filter((entry) => entry.isFile() && path.extname(entry.name).toLowerCase() === EXT_THORIUM)
        .map((entry) => entry.name));
    for (const profile of [...selected, ...rejected]) {
        if (!names.delete(profile.fileName)) return false;
        if ("error" in profile && !fileRevisions.has(profile)) continue;
        if (!isProfileFileCurrent(profile)) return false;
    }
    return names.size === 0;
}

export async function customizationPackageProvisioningFromFolder(
    wellKnownFolder: string, known?: ICustomizationProfileProvisioned[],
): Promise<ProfileScan> {
    // The watcher may be recovering after the profile directory itself was removed.
    if (!fs.lstatSync(wellKnownFolder, { throwIfNoEntry: false })) fs.mkdirSync(wellKnownFolder);
    if (!isProfileDirectory(wellKnownFolder)) throw new Error("Expected a regular profile directory");
    const entries = fs.readdirSync(wellKnownFolder, { withFileTypes: true });
    const byName = new Map(known?.map((profile) => [profile.fileName, profile]));
    const rejected: ICustomizationProfileProvisionedWithError[] = [];
    let selected: ICustomizationProfileProvisioned[] = [];
    // Prefer the installed file on a tie. On cold start use a stable, locale-independent filename order.
    entries.sort((a, b) => Number(byName.has(b.name)) - Number(byName.has(a.name)) ||
        Number(a.name > b.name) - Number(a.name < b.name));
    for (const entry of entries) {
        if (!entry.isFile()) continue;
        const fileName = entry.name;
        if (!known && abandonedTransfer.test(fileName)) {
            const file = path.join(wellKnownFolder, fileName);
            try {
                if (Date.now() - fs.statSync(file).mtimeMs > 24 * 60 * 60_000) fs.unlinkSync(file);
            } catch (e) {
                debug("Cannot remove abandoned profile transfer", fileName, e);
            }
        }
        if (path.extname(fileName).toLowerCase() !== EXT_THORIUM) continue;
        const previous = byName.get(fileName);
        const invalid = known && rejectedArchives.get(fileName);
        let profile: ICustomizationProfileProvisionedWithError;
        if (previous && isProfileFileCurrent(previous)) {
            profile = previous;
        } else if (invalid && isProfileFileCurrent(invalid)) {
            profile = invalid;
        } else {
            const controller = new AbortController();
            let timer: NodeJS.Timeout;
            const deadline = new Promise<ICustomizationProfileProvisionedWithError>((resolve) => {
                timer = setTimeout(() => {
                    resolve({ fileName, error: true, timedOut: true, message: "Profile verification timed out" });
                    controller.abort();
                }, PROFILE_STAGE_LIMIT_MS);
            });
            profile = await Promise.race([
                customizationPackageProvisioning(fileName, { signal: controller.signal }),
                deadline,
            ]).finally(() => clearTimeout(timer));
        }
        if ("error" in profile) {
            rejected.push(profile);
        } else {
            const [next, obsolete] = selectProfileVersion(selected, profile);
            selected = next;
            if (obsolete) rejected.push(obsolete);
        }
    }
    // Periodic scans must not repeatedly hash unchanged invalid archives. A timeout
    // or an incomplete read has no verified revision and must be tried again.
    rejectedArchives = new Map(rejected.filter((entry): entry is ICustomizationProfileError =>
        "error" in entry && fileRevisions.has(entry)).map((entry) => [entry.fileName, entry]));
    return [selected, rejected];
}

export async function customizationPackageProvisioning(
    packageFileName: string, options?: IProfileVerificationOptions & { requireSignature?: boolean },
): Promise<ICustomizationProfileProvisionedWithError> {
    let revision: IFileRevision | undefined;
    try {
        if (!isProfileDirectory(customizationWellKnownFolder)) throw new Error("Expected a regular profile directory");
        const file = path.join(customizationWellKnownFolder, packageFileName);
        revision = fileRevision(await fs.promises.lstat(file, { bigint: true }));
        if (!revision) throw new Error("Expected a regular profile archive");
        const archive = await verifyProfileArchive(
            file, _CUSTOMIZATION_PROFILE_PUB_KEY,
            __TH__IS_DEV__ && !options?.requireSignature, options,
        );
        options?.signal?.throwIfAborted();
        // A fresh ECDSA signature can cover the same manifest and resources.
        const { signature, ...payload } = archive.manifest;
        const hash = createHash("sha256").update(JsonStringifySortedKeys(payload));
        if (!signature) {
            const resources = new Map(archive.digests);
            resources.delete("manifest.json");
            hash.update(profileContentHash(resources));
        }
        const content = hash.digest("hex");
        const profile = buildProvisionedProfile(packageFileName, archive, content);
        verifiedArchives.set(profile, { digests: archive.digests, content });
        fileRevisions.set(profile, revision);
        return profile;
    } catch (error) {
        debug("Error when provisioning this profile", packageFileName, error);
        const rejected = { fileName: packageFileName, error: true, message: String(error) };
        const cause = error as NodeJS.ErrnoException;
        if (revision && !options?.signal?.aborted && !cause?.syscall && !Object.hasOwn(osConstants.errno, cause?.code)) {
            fileRevisions.set(rejected, revision);
        }
        return rejected;
    }
}

function presentationColor({ neutral, primary, secondary, border, background, appName, scrollbarThumb, buttonsBorder }: ICustomizationManifestColor) {
    return { neutral, primary, secondary, border, background, appName, scrollbarThumb, buttonsBorder };
}

function presentationLink({ href, rel, type, title, language, width, height }: ICustomizationLink): ICustomizationLink {
    const validTitle = typeof title === "string" || (title && typeof title === "object" &&
        !Array.isArray(title) && Object.values(title).every((text) => typeof text === "string"));
    return {
        href,
        ...(typeof rel === "string" && { rel }),
        ...(typeof type === "string" && { type }),
        ...(validTitle && { title }),
        ...(typeof language === "string" && { language }),
        ...(typeof width === "number" && { width }),
        ...(typeof height === "number" && { height }),
    };
}

function buildProvisionedProfile(
    packageFileName: string, { manifest, digests }: Awaited<ReturnType<typeof verifyProfileArchive>>,
    revision: string,
): ICustomizationProfileProvisioned {
    const version = Date.parse(manifest.modified ?? manifest.created);
    if (!Number.isFinite(version)) throw new Error("Invalid profile timestamp");
    // The library window can display any of the logos, depending on the available area.
    const logos = manifest.images?.filter((ln) => ln?.rel === "logo") ?? [];
    for (const logo of logos) {
        if (typeof logo.href !== "string" || !logo.href.trim()) {
            throw new Error("Missing or invalid profile logo href");
        }
        if (!digests.has(profileEntryName(logo.href))) {
            throw new Error("Missing profile logo resource");
        }
    }
    const logoObj = logos[0];
    debug("find manifest for this profile", manifest.identifier, manifest.version, " LOGO Obj:", logoObj);
    const baseUrl = profileBaseUrl(manifest.identifier, revision);
    const logoUrl = logoObj ? profileAssetUrl(baseUrl, logoObj.href) : undefined;

    const selfLinkUrl = manifest.links?.find(({ rel }) => rel === "self")?.href;

    const publicationsView = [];
    const publications = manifest.publications;
    if (publications?.length) {
        const opdsFeedViewConverter = diMainGet("opds-feed-view-converter");

        for (const publication of publications) {
            const opdsPubJson = structuredClone(publication) as { links?: ICustomizationLink[]; images?: ICustomizationLink[] };
            try {
                const assetDigests = new Map<string, string>();
                for (const resources of [opdsPubJson.links, opdsPubJson.images]) {
                    if (!Array.isArray(resources)) continue;
                    for (const resource of resources) {
                        if (typeof resource?.href !== "string") continue;
                        if (resource.href.startsWith("//")) {
                            // An archive has no HTTP origin to supply an implicit scheme.
                            resource.href = "https:" + resource.href;
                        } else if (!/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(resource.href)) {
                            const digest = digests.get(profileEntryName(resource.href));
                            resource.href = profileAssetUrl(baseUrl, resource.href);
                            if (digest) assetDigests.set(resource.href, digest.digest.toString("hex"));
                        }
                    }
                }
                const opdsPublication = TaJsonDeserialize(opdsPubJson, OPDSPublication);
                const opdsPubView = opdsFeedViewConverter.convertOpdsPublicationToView(opdsPublication, baseUrl, assetDigests);
                if (opdsPubView) {
                    publicationsView.push({ ...opdsPubView, profileSource: { id: manifest.identifier, revision } });
                }
            } catch (e) {
                debug("ERROR to load a publication from the profile", (opdsPubJson as any)?.metadata?.identifier);
                debug(e);
            }
        }

    }

    return {
        id: manifest.identifier,
        fileName: packageFileName,
        version,
        revision,
        presentation: {
            theme: { color: {
                light: presentationColor(manifest.theme.color.light),
                dark: presentationColor(manifest.theme.color.dark),
            } },
            images: (manifest.images ?? []).filter(({ href }) => typeof href === "string").map(presentationLink),
            links: (manifest.links ?? []).filter(({ href }) => typeof href === "string").map((link) => {
                const auth = link.properties?.authenticate;
                return {
                    ...presentationLink(link),
                    properties: typeof auth?.href === "string" ? { authenticate: presentationLink(auth) } : {},
                };
            }),
        },
        logoUrl,
        title: manifest.title,
        description: manifest.description,
        opdsPublicationView: publicationsView,
        selfLinkUrl,
    };
}
