// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END=

import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { isDeepStrictEqual } from "node:util";
import debug_ from "debug";
import {
    type IProfileResourceDigest, type IProfileVerificationOptions, profileEntryName, verifyProfileArchive, withProfileArchive,
} from "readium-desktop/common/readium/customization/profileArchive";
import * as path from "node:path";
import * as fs from "node:fs";
import { ICustomizationProfileProvisioned, ICustomizationProfileProvisionedWithError } from "readium-desktop/common/redux/states/customization";
import { _CUSTOMIZATION_PROFILE_PUB_KEY } from "readium-desktop/preprocessor-directives";
import { URL_PROTOCOL_THORIUMHTTPS, URL_HOST_COMMON, URL_PATH_PREFIX_CUSTOMPROFILEZIP } from "readium-desktop/common/streamerProtocol";
import { encodeURIComponent_RFC3986 } from "@r2-utils-js/_utils/http/UrlUtils";
import { diMainGet } from "../di";
import { TaJsonDeserialize } from "@r2-lcp-js/serializable";
import { OPDSPublication } from "@r2-opds-js/opds/opds2/opds2-publication";
import isURL from "readium-desktop/common/utils/isURL";
import { EXT_THORIUM } from "readium-desktop/common/extension";
import { USER_DATA_FOLDER } from "readium-desktop/common/constant";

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

// Only profiles provisioned in this process have trusted digests. Keep them out of Redux and IPC.
const verifiedArchives = new WeakMap<ICustomizationProfileProvisioned, {
    digests: ReadonlyMap<string, IProfileResourceDigest>;
    revision: string;
}>();

function fileRevision(stat: fs.BigIntStats) {
    return stat?.isFile() ? `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}` : undefined;
}

export function isProfileFileCurrent(profile: ICustomizationProfileProvisioned): boolean {
    const revision = verifiedArchives.get(profile)?.revision;
    return revision !== undefined && revision === fileRevision(fs.lstatSync(
        path.join(customizationWellKnownFolder, profile.fileName), { bigint: true, throwIfNoEntry: false },
    ));
}

export function sameVerifiedArchive(a: ICustomizationProfileProvisioned, b: ICustomizationProfileProvisioned): boolean {
    return verifiedArchives.has(a) && isDeepStrictEqual(verifiedArchives.get(a), verifiedArchives.get(b));
}

export function getVerifiedProfileAssetSize(profile: ICustomizationProfileProvisioned, pathInZip: string): number | undefined {
    return verifiedArchives.get(profile)?.digests.get(profileEntryName(pathInZip))?.size;
}

export async function readProfileAsset(profile: ICustomizationProfileProvisioned, pathInZip: string, destination?: string) {
    const name = profileEntryName(pathInZip);
    const expected = verifiedArchives.get(profile)?.digests.get(name);
    if (!expected) {
        throw new Error("Unverified profile entry");
    }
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

export function customizationPackageProvisioningCheckVersion(profilesProvisionedAndLatest: ICustomizationProfileProvisioned[], packagesNotProvisionedOrOnError: ICustomizationProfileProvisionedWithError[], profile: ICustomizationProfileProvisioned): [ICustomizationProfileProvisioned[], ICustomizationProfileProvisionedWithError[]] {

    const profileProvisionedWithSameId = profilesProvisionedAndLatest.filter(({id}) => id === profile.id);
    profileProvisionedWithSameId.push(profile);

    profileProvisionedWithSameId.sort(({version: va}, {version: vb}) => va - vb);

    const profileLastVersion = profileProvisionedWithSameId.pop();

    const provisionedProfile = profilesProvisionedAndLatest.filter(({id}) => !(id === profile.id));
    provisionedProfile.push(profileLastVersion);
    provisionedProfile.sort(({ id: a }, { id: b }) => a.localeCompare(b));

    packagesNotProvisionedOrOnError.push(...profileProvisionedWithSameId as ICustomizationProfileProvisionedWithError[]);
    return [provisionedProfile, packagesNotProvisionedOrOnError]; // [packagesProvisioned, packagesNotProvisionedOrOnError]
}

export async function customizationPackageProvisioningFromFolder(wellKnownFolder: string): Promise<[ICustomizationProfileProvisioned[], ICustomizationProfileProvisionedWithError[]]>{

    const results = fs.readdirSync(wellKnownFolder, {withFileTypes: true});

    let packagesNotProvisionedOrOnError: ICustomizationProfileProvisionedWithError[] = [];
    let packagesProvisionedAndLatest: ICustomizationProfileProvisioned[] = [];
    for (const dirent of results) {
        if (dirent.isFile() && path.extname(dirent.name) === EXT_THORIUM) {
            const packageFileName = dirent.name;
            debug("Found => ", packageFileName);
            const controller = new AbortController();
            let timer: NodeJS.Timeout;
            const deadline = new Promise<ICustomizationProfileProvisionedWithError>((resolve) => {
                timer = setTimeout(() => {
                    resolve({ fileName: packageFileName, error: true, timedOut: true, message: "Profile verification timed out" });
                    controller.abort();
                }, PROFILE_STAGE_LIMIT_MS);
            });
            const profileProvisionedOrOnError = await Promise.race([
                customizationPackageProvisioning(packageFileName, { signal: controller.signal }),
                deadline,
            ]).finally(() => clearTimeout(timer));
            if ("error" in profileProvisionedOrOnError) {
                debug("ERROR: Profile not provisioned, due to error :", profileProvisionedOrOnError.message);
                packagesNotProvisionedOrOnError.push(profileProvisionedOrOnError);
            } else {

                [packagesProvisionedAndLatest, packagesNotProvisionedOrOnError] = customizationPackageProvisioningCheckVersion(
                    packagesProvisionedAndLatest,
                    packagesNotProvisionedOrOnError,
                    profileProvisionedOrOnError,
                );
            }
        }
    }

    return [packagesProvisionedAndLatest, packagesNotProvisionedOrOnError];
}

export async function customizationPackageProvisioning(
    packageFileName: string, options?: IProfileVerificationOptions & { requireSignature?: boolean },
): Promise<ICustomizationProfileProvisionedWithError> {
    try {
        const file = path.join(customizationWellKnownFolder, packageFileName);
        const revision = fileRevision(await fs.promises.lstat(file, { bigint: true }));
        const archive = await verifyProfileArchive(
            file, _CUSTOMIZATION_PROFILE_PUB_KEY,
            __TH__IS_DEV__ && !options?.requireSignature, options,
        );
        options?.signal?.throwIfAborted();
        const profile = buildProvisionedProfile(packageFileName, archive);
        verifiedArchives.set(profile, { revision, digests: archive.digests });
        return profile;
    } catch (error) {
        debug("Error when provisioning this profile", packageFileName, error);
        return { fileName: packageFileName, error: true, message: String(error) };
    }
}

function buildProvisionedProfile(
    packageFileName: string, { manifest, digests }: Awaited<ReturnType<typeof verifyProfileArchive>>,
): ICustomizationProfileProvisioned {
    const version = Date.parse(manifest.modified ?? manifest.created);
    if (!Number.isFinite(version)) throw new Error("Invalid profile timestamp");
    const logoObj = manifest.images?.find((ln) => ln?.rel === "logo");
    if (logoObj && (typeof logoObj.href !== "string" || !logoObj.href.trim())) {
        throw new Error("Missing or invalid profile logo href");
    }
    if (logoObj && !digests.has(profileEntryName(logoObj.href))) {
        throw new Error("Missing profile logo resource");
    }
    debug("find manifest for this profile", manifest.identifier, manifest.version, " LOGO Obj:", logoObj);
    const baseUrl = `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_CUSTOMPROFILEZIP}/${encodeURIComponent_RFC3986(Buffer.from(manifest.identifier).toString("base64"))}/`;
    const logoUrl = logoObj ? baseUrl + encodeURIComponent_RFC3986(Buffer.from(logoObj.href).toString("base64")) : undefined;

    const selfLinkUrl = manifest.links?.find(({ rel }) => rel === "self")?.href;

    const publicationsView = [];
    const publications = manifest.publications;
    if (publications?.length) {
        const opdsFeedViewConverter = diMainGet("opds-feed-view-converter");

        for (const opdsPubJson of publications) {

            const opdsPubJsonLinks = (opdsPubJson as any).links;
            if (typeof opdsPubJsonLinks === "object" && Array.isArray(opdsPubJsonLinks)) {
                for (const _link of opdsPubJsonLinks) {
                    debug("_link.href === \"", _link.href, "\"");
                    if (typeof _link.href === "string") {
                        if (isURL(_link.href)) {
                            // let's go !
                        } else {
                            _link.href = baseUrl + encodeURIComponent_RFC3986(Buffer.from(_link.href).toString("base64"));
                        }
                        debug("_link.href === \"", _link.href, "\"");
                    }
                }
            }

            const opdsPubJsonImages = (opdsPubJson as any).images;
            if (typeof opdsPubJsonImages === "object" && Array.isArray(opdsPubJsonImages)) {
                for (const _image of opdsPubJsonImages) {
                    debug("_image.href === \"", _image.href, "\"");
                    if (typeof _image.href === "string") {
                        if (isURL(_image.href)) {
                            // let's go !
                        } else {
                            _image.href = baseUrl + encodeURIComponent_RFC3986(Buffer.from(_image.href).toString("base64"));
                        }
                        debug("_image.href === \"", _image.href, "\"");
                    }
                }
            }

            debug("opdsPubJson:");
            debug(opdsPubJson);

            try {
                const opdsPublication = TaJsonDeserialize(
                    opdsPubJson,
                    OPDSPublication,
                );
                const opdsPubView = opdsFeedViewConverter.convertOpdsPublicationToView(opdsPublication, "/");
                if (opdsPubView) {
                    publicationsView.push(opdsPubView);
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
        logoUrl,
        title: manifest.title,
        description: manifest.description,
        opdsPublicationView: publicationsView,
        selfLinkUrl,
    };
}
