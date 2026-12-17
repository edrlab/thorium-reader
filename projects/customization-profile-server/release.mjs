export const PROFILE_MEDIA_TYPE = "application/vnd.edrlab.thorium+zip";

export function isValidName(name) {
    return typeof name === "string" && name.length <= 63 && /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(name);
}

export function validateRelease(release) {
    const isDigest = (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
    if (!Number.isSafeInteger(release?.timestamp) || release.timestamp < 1 || release.timestamp * 1000 > Date.now() ||
        !isDigest(release.current) || (release.legacy !== undefined && !isDigest(release.legacy))) {
        throw new Error("Invalid profile release metadata");
    }
    return release;
}

export function archiveKey(prefix, tag, digest) {
    return `${prefix}/${tag}-${digest}.thorium`;
}
