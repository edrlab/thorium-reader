import { createServer } from "node:http";
import { pipeline } from "node:stream/promises";
import { createRegistry, isValidName, PROFILE_MEDIA_TYPE } from "./registry.mjs";

function isUnchanged(headers, timestamp, etag, legacy) {
    const match = headers["if-none-match"];
    if (match !== undefined) {
        // Thorium 3.5.1 sends the installed manifest date instead of a quoted ETag.
        if (legacy && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(match)) {
            return Math.floor(Date.parse(match) / 1000) === timestamp;
        }
        return match === "*" || match.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag);
    }
    const since = headers["if-modified-since"];
    const alternate = headers["if-not-modified"];
    if (since === undefined && (alternate === etag || alternate === String(timestamp))) return true;
    const date = since ?? alternate;
    return date && new Date(date).toUTCString() === date && Date.parse(date) >= timestamp * 1000;
}

export function createProfileServer(options) {
    const latestProfile = createRegistry(options);
    return createServer(async (request, response) => {
        const path = request.url.split("?", 1)[0];
        const route = /^\/([^/]+)\/([^/]+)\/download$/.exec(path);
        response.setHeader("Cache-Control", "no-store");
        if (!route || !isValidName(route[1]) || !isValidName(route[2])) {
            response.writeHead(404).end();
            return;
        }
        if (request.method !== "GET" && request.method !== "HEAD") {
            response.writeHead(405, { Allow: "GET, HEAD" }).end();
            return;
        }

        response.setHeader("Vary", "User-Agent");
        const legacy = /(?:^|\s)EDRLab\.ThoriumReader\/3\.5\.1(?:\s|$)/.test(request.headers["user-agent"] ?? "");
        const controller = new AbortController();
        response.once("close", () => controller.abort());
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(240_000)]);
        try {
            const [, customer, profile] = route;
            const artifact = await latestProfile(customer, profile, signal, legacy);
            if (!artifact) {
                if (legacy) {
                    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
                        .end("Legacy CRC32 profile package unavailable");
                } else {
                    response.writeHead(404).end();
                }
                return;
            }
            const etag = `"${artifact.tag}"`;
            const headers = {
                "Cache-Control": "public, no-cache",
                ETag: etag,
                "Last-Modified": new Date(artifact.timestamp * 1000).toUTCString(),
            };
            if (isUnchanged(request.headers, artifact.timestamp, etag, legacy)) {
                response.writeHead(304, headers).end();
                return;
            }
            headers["Content-Type"] = PROFILE_MEDIA_TYPE;
            headers["Content-Disposition"] = `attachment; filename="${profile}.thorium"`;
            if (request.method === "HEAD") {
                response.writeHead(200, { ...headers, "Content-Length": artifact.size }).end();
                return;
            }
            const body = await artifact.download();
            // Cloud Run requires streaming for HTTP/1 responses above 32 MiB.
            if (artifact.size <= 32 * 1024 * 1024) headers["Content-Length"] = artifact.size;
            response.writeHead(200, headers);
            await pipeline(body, response, { signal });
        } catch (error) {
            if (controller.signal.aborted) return;
            console.error("Profile download failed", error.message);
            if (response.headersSent) response.destroy();
            else response.writeHead(error.name === "TimeoutError" ? 504 : 502).end();
        }
    });
}

if (import.meta.main) {
    const port = Number(process.env.PORT ?? 8080);
    const server = createProfileServer({
        registry: process.env.PROFILE_REGISTRY,
        accessToken: process.env.PROFILE_ACCESS_TOKEN,
    });
    server.listen(port, "0.0.0.0", () => console.log(`Listening on port ${port}`));
    process.once("SIGTERM", () => server.close());
}
