import { createHash } from "node:crypto";

export const PROFILE_MEDIA_TYPE = "application/vnd.edrlab.thorium+zip";
const manifestType = "application/vnd.oci.image.manifest.v1+json";
const tokenUrl = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

export function validateRegistry(registry) {
    if (!/^[a-z0-9-]+-docker\.pkg\.dev\/[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9_-]*$/.test(registry)) {
        throw new Error("Expected PROFILE_REGISTRY=LOCATION-docker.pkg.dev/PROJECT/REPOSITORY");
    }
    return registry;
}

export function isValidName(name) {
    return typeof name === "string" && name.length <= 63 && /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(name);
}

async function readJson(response, operation) {
    if (response.status !== 200) {
        await response.body?.cancel();
        throw new Error(`${operation} returned ${response.status}`);
    }
    return response.json();
}

async function latestTimestamp(url, request, options) {
    const now = Math.floor(Date.now() / 1000);
    const visited = new Set();
    let timestamp = 0;
    let page = new URL(`${url}/tags/list`);
    for (;;) {
        if (visited.has(page.href)) throw new Error("Repeated registry pagination URL");
        visited.add(page.href);
        const response = await request(page, options);
        if (response.status === 404) {
            await response.body?.cancel();
            return undefined;
        }
        const { tags } = await readJson(response, "Listing tags");
        for (const tag of tags ?? []) {
            if (/^[1-9]\d*$/.test(tag) && Number(tag) <= now) timestamp = Math.max(timestamp, Number(tag));
        }
        const next = response.headers.get("link")?.match(/<([^>]+)>;\s*rel="?next"?/i);
        if (!next) return timestamp;
        const target = new URL(next[1], page);
        if (target.origin !== page.origin || target.pathname !== page.pathname || target.hash) {
            throw new Error("Unexpected registry pagination link");
        }
        page = target;
    }
}

async function* verifiedBytes(body, layer) {
    const hash = createHash("sha256");
    let size = 0;
    let last;
    for await (const chunk of body) {
        size += chunk.byteLength;
        if (size > layer.size) throw new Error("Oversized profile layer");
        hash.update(chunk);
        // Hold the final chunk until the digest matches, including for Content-Length responses.
        if (last) yield last;
        last = chunk;
    }
    if (size !== layer.size || `sha256:${hash.digest("hex")}` !== layer.digest) {
        throw new Error("Invalid profile layer size or digest");
    }
    yield last;
}

export function createRegistry({ registry, accessToken, request = fetch }) {
    const [host, project, repository] = validateRegistry(registry).split("/");
    const base = `https://${host}/v2/${project}/${repository}`;
    let token = accessToken;
    let expiresAt = accessToken ? Infinity : 0;
    let refresh;

    async function refreshToken() {
        const response = await request(tokenUrl, {
            headers: { "Metadata-Flavor": "Google" },
            redirect: "error",
            signal: AbortSignal.timeout(5000),
        });
        const credentials = await readJson(response, "Metadata server");
        if (!credentials.access_token || !(credentials.expires_in > 0)) throw new Error("Invalid access token response");
        token = credentials.access_token;
        expiresAt = Date.now() + (credentials.expires_in - 60) * 1000;
    }

    return async function latestProfile(customer, profile, signal, legacy = false) {
        if (Date.now() >= expiresAt) {
            refresh ??= refreshToken().finally(() => { refresh = undefined; });
            await refresh;
        }
        const url = `${base}/${customer}/${profile}`;
        const headers = { Authorization: `Bearer ${token}` };
        const timestamp = await latestTimestamp(url, request, { headers, signal, redirect: "error" });
        if (!timestamp) return undefined;

        const tag = legacy ? `${timestamp}-legacy` : String(timestamp);
        const response = await request(`${url}/manifests/${tag}`, {
            headers: { ...headers, Accept: manifestType }, signal, redirect: "error",
        });
        if (legacy && response.status === 404) {
            await response.body?.cancel();
            return undefined;
        }
        const manifest = await readJson(response, "Reading manifest");
        const layer = manifest.layers?.[0];
        if (manifest.artifactType !== PROFILE_MEDIA_TYPE || manifest.layers?.length !== 1 ||
            layer?.mediaType !== PROFILE_MEDIA_TYPE || !/^sha256:[a-f0-9]{64}$/.test(layer.digest) ||
            !Number.isSafeInteger(layer.size) || layer.size <= 0) {
            throw new Error("Expected a single Thorium profile layer");
        }
        return {
            tag,
            timestamp,
            size: layer.size,
            async download() {
                const blob = await request(`${url}/blobs/${layer.digest}`, { headers, signal });
                const length = blob.headers.get("content-length");
                if (blob.status !== 200 || !blob.body || (length !== null && Number(length) !== layer.size)) {
                    await blob.body?.cancel();
                    throw new Error(`Invalid registry blob (HTTP ${blob.status})`);
                }
                return verifiedBytes(blob.body, layer);
            },
        };
    };
}
