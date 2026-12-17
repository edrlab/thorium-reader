import { archiveKey, isValidName, PROFILE_MEDIA_TYPE, validateRelease } from "./release.mjs";

function needsLegacyProfile(userAgent) {
    const version = /(?:^|\s)EDRLab\.ThoriumReader\/(\d+)\.(\d+)(?:\.\d+)?(?:-[\w.-]+)?(?:\+[\w.-]+)?(?=\s|$)/.exec(userAgent);
    if (!version) return false;
    const major = Number(version[1]);
    return major < 3 || (major === 3 && Number(version[2]) < 6);
}

function isUnchanged(headers, timestamp, etag, legacy) {
    const match = headers.get("If-None-Match");
    if (match === null) return headers.get("If-Not-Modified") === etag;
    // Thorium 3.5.1 sends the installed manifest date instead of a quoted ETag.
    if (legacy && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(match)) {
        return Math.floor(Date.parse(match) / 1000) === timestamp;
    }
    return match === "*" || match.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag);
}

export default {
    async fetch(request, { PROFILES: bucket }) {
        const route = /^\/customer\/([^/]+)\/profile\/([^/]+)\/download$/.exec(new URL(request.url).pathname);
        const noStore = { "Cache-Control": "no-store" };
        if (!route || !isValidName(route[1]) || !isValidName(route[2])) {
            return new Response(null, { status: 404, headers: noStore });
        }
        const head = request.method === "HEAD";
        if (!head && request.method !== "GET") {
            return new Response(null, { status: 405, headers: { ...noStore, Allow: "GET, HEAD" } });
        }

        const [, customer, profile] = route;
        const prefix = `${customer}/${profile}`;
        const legacy = needsLegacyProfile(request.headers.get("User-Agent"));
        try {
            const pointer = await bucket.get(`${prefix}/latest.json`);
            const release = pointer && validateRelease(await pointer.json());
            if (!release || (legacy && !release.legacy)) {
                const message = legacy && !head ? "Legacy CRC32 profile package unavailable" : null;
                return new Response(message, { status: 404, headers: noStore });
            }

            // Both formats share a date, so only a format-specific ETag can revalidate a response.
            const tag = legacy ? `${release.timestamp}-legacy` : String(release.timestamp);
            const digest = legacy ? release.legacy : release.current;
            const key = archiveKey(prefix, tag, digest);
            const headers = { "Cache-Control": "public, no-cache", ETag: `"${tag}"` };
            const unchanged = isUnchanged(request.headers, release.timestamp, headers.ETag, legacy);
            const archive = head || unchanged ? await bucket.head(key) : await bucket.get(key);
            if (!archive || !archive.size || archive.checksums.toJSON().sha256 !== digest) {
                await archive?.body?.cancel();
                throw new Error("Missing or invalid profile archive");
            }
            if (unchanged) return new Response(null, { status: 304, headers });

            headers["Content-Type"] = PROFILE_MEDIA_TYPE;
            headers["Content-Disposition"] = `attachment; filename="${profile}.thorium"`;
            headers["Content-Length"] = String(archive.size);
            return new Response(head ? null : archive.body, { headers });
        } catch (error) {
            console.error("Profile download failed", error.message);
            return new Response(null, { status: 502, headers: noStore });
        }
    },
};
