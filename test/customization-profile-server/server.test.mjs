import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { get } from "node:http";
import { buffer } from "node:stream/consumers";
import { test } from "node:test";
import { PROFILE_MEDIA_TYPE } from "../../projects/customization-profile-server/registry.mjs";
import { createProfileServer } from "../../projects/customization-profile-server/server.mjs";

const registry = "europe-west1-docker.pkg.dev/example-project/profiles";
const image = "https://europe-west1-docker.pkg.dev/v2/example-project/profiles/acme/my_books";
const route = "/acme/my_books/download";
const timestamp = 1738555506;
const modified = "Mon, 03 Feb 2025 04:05:06 GMT";
const etag = '"1738555506"';
const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xfe, 0xff]);
const layer = {
    digest: "sha256:" + createHash("sha256").update(bytes).digest("hex"),
    mediaType: PROFILE_MEDIA_TYPE,
    size: bytes.length,
};
const manifest = { artifactType: PROFILE_MEDIA_TYPE, layers: [layer] };
const legacyAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
    "EDRLab.ThoriumReader/3.5.1 Chrome/146.0.7680.216 Electron/41.10.7 Safari/537.36";

async function listen(t, request, accessToken) {
    const server = createProfileServer({ registry, request, accessToken });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    return `http://127.0.0.1:${server.address().port}`;
}

test("selects the matching legacy release for acquisition, HEAD and conditional updates", async (t) => {
    const legacyBytes = Buffer.from("legacy archive");
    const legacyLayer = {
        mediaType: PROFILE_MEDIA_TYPE,
        digest: "sha256:" + createHash("sha256").update(legacyBytes).digest("hex"),
        size: legacyBytes.length,
    };
    let downloads = 0;
    const origin = await listen(t, (url) => {
        switch (String(url)) {
            case `${image}/tags/list`:
                return Response.json({ tags: [String(timestamp), `${timestamp}-legacy`, "1740000000-legacy"] });
            case `${image}/manifests/${timestamp}-legacy`:
                return Response.json({ ...manifest, layers: [legacyLayer] });
            case `${image}/blobs/${legacyLayer.digest}`:
                downloads++;
                return new Response(legacyBytes);
            default:
                throw new Error("Unexpected registry request");
        }
    }, "reader");
    const legacyTag = `"${timestamp}-legacy"`;
    for (const [method, conditions, status] of [
        ["GET", {}, 200],
        ["HEAD", {}, 200],
        ["GET", { "If-None-Match": "2025-02-03T04:05:05.000Z" }, 200],
        ["GET", { "If-None-Match": "2025-02-03T04:05:06.000Z" }, 304],
        ["GET", { "If-None-Match": legacyTag }, 304],
        ["GET", { "If-None-Match": etag }, 200],
        ["GET", { "If-Modified-Since": modified }, 200],
        ["GET", { "If-Not-Modified": String(timestamp) }, 200],
        ["HEAD", { "If-None-Match": legacyTag }, 304],
    ]) {
        const headers = { "User-Agent": legacyAgent, ...conditions };
        const response = await fetch(origin + route, { headers, method });
        assert.equal(response.status, status);
        assert.equal(response.headers.has("vary"), false);
        assert.equal(response.headers.get("cache-control"), "public, no-cache");
        assert.equal(response.headers.get("etag"), legacyTag);
        assert.equal(response.headers.has("last-modified"), false);
        if (status === 200) assert.equal(response.headers.get("content-length"), String(legacyBytes.length));
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), method === "GET" && status === 200 ? legacyBytes : Buffer.alloc(0));
    }
    assert.equal(downloads, 5);
});

test("selects legacy downloads and ISO updates for Thorium release lines before 3.6", async (t) => {
    const origin = await listen(t, (url) => {
        if (String(url) === `${image}/tags/list`) return Response.json({ tags: [String(timestamp)] });
        if (url === `${image}/manifests/${timestamp}-legacy`) return Response.json(manifest);
        if (url === `${image}/blobs/${layer.digest}`) return new Response(bytes);
        throw new Error("Unexpected registry request");
    }, "reader");
    for (const version of ["2.12.0", "3.0.0", "3.4.9", "3.5", "3.5.0", "3.5.10", "3.5.1-beta.1"]) {
        const headers = { "User-Agent": legacyAgent.replace("3.5.1", version) };
        const download = await fetch(origin + route, { headers });
        assert.equal(download.status, 200, version);
        assert.equal(download.headers.get("etag"), `"${timestamp}-legacy"`);
        assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
        headers["If-None-Match"] = "2025-02-03T04:05:06.000Z";
        const update = await fetch(origin + route, { headers });
        assert.equal(update.status, 304, version);
    }
});

test("keeps current downloads and updates for missing or nonmatching agents", async (t) => {
    const origin = await listen(t, (url) => {
        if (String(url) === `${image}/tags/list`) return Response.json({ tags: [String(timestamp)] });
        if (url === `${image}/manifests/${timestamp}`) return Response.json(manifest);
        if (url === `${image}/blobs/${layer.digest}`) return new Response(bytes);
        throw new Error("Unexpected registry request");
    }, "reader");
    // node:http leaves User-Agent absent, whereas fetch supplies a default.
    for (const agent of [
        undefined, "thorium-desktop", "OtherEDRLab.ThoriumReader/3.5.1", "EDRLab.ThoriumReader/3.5.1oops",
        "EDRLab.ThoriumReader/3.6.0-beta.1", "EDRLab.ThoriumReader/3.6.0", "EDRLab.ThoriumReader/3.10.0",
        "EDRLab.ThoriumReader/4.0.0",
    ]) {
        for (const validator of [undefined, etag, `"${timestamp}-legacy"`, "2025-02-03T04:05:06.000Z"]) {
            const headers = {};
            if (agent) headers["User-Agent"] = agent;
            if (validator) headers["If-None-Match"] = validator;
            const [response] = await once(get(origin + route, { headers }), "response");
            assert.equal(response.statusCode, validator === etag ? 304 : 200);
            assert.equal(response.headers.vary, undefined);
            assert.equal(response.headers["last-modified"], undefined);
            assert.equal(response.headers["cache-control"], "public, no-cache");
            assert.equal(response.headers.etag, etag);
            assert.deepEqual(await buffer(response), validator === etag ? Buffer.alloc(0) : bytes);
        }
    }
});

test("reports a missing legacy release before evaluating validators without falling back", async (t) => {
    const calls = [];
    const origin = await listen(t, (url) => {
        if (String(url) === `${image}/tags/list`) return Response.json({ tags: [String(timestamp), "1600000000-legacy"] });
        calls.push(url);
        return new Response(null, { status: 404 });
    }, "reader");
    for (const headers of [{}, { "If-None-Match": "2025-02-03T04:05:06.000Z" }]) {
        const response = await fetch(origin + route, { headers: { "User-Agent": legacyAgent, ...headers } });
        assert.equal(response.status, 404);
        assert.equal(response.headers.has("vary"), false);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.match(await response.text(), /Legacy CRC32 profile package unavailable/);
    }
    assert.deepEqual(calls, Array(2).fill(`${image}/manifests/${timestamp}-legacy`));
});

test("selects the newest signed timestamp across pages and rechecks on every download", async (t) => {
    let tokens = 0;
    let current = timestamp;
    const calls = [];
    const origin = await listen(t, (url, { headers }) => {
        if (String(url) === "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token") {
            tokens++;
            assert.equal(headers["Metadata-Flavor"], "Google");
            return Response.json({ access_token: "reader", expires_in: 3600 });
        }
        assert.equal(headers.Authorization, "Bearer reader");
        calls.push(String(url));
        switch (String(url)) {
            case `${image}/tags/list`:
                return Response.json({ tags: ["latest", "999999999", "9999999999", "01738555509"] }, {
                    headers: { Link: '<?last=999999999>; rel="next"' },
                });
            case `${image}/tags/list?last=999999999`:
                return Response.json({ tags: [String(current), "1600000000", "1740000000-dev"] });
            case `${image}/manifests/${current}`:
                assert.equal(headers.Accept, "application/vnd.oci.image.manifest.v1+json");
                return Response.json(manifest);
            case `${image}/blobs/${layer.digest}`:
                return new Response(bytes);
            default:
                throw new Error("Unexpected registry request");
        }
    });
    const response = await fetch(origin + route + "?version=999999999", { headers: { Authorization: "Bearer client" } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("etag"), etag);
    assert.equal(response.headers.has("last-modified"), false);
    assert.equal(response.headers.get("cache-control"), "public, no-cache");
    assert.equal(response.headers.get("content-type"), "application/vnd.edrlab.thorium+zip");
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="my_books.thorium"');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    assert.equal(calls.at(-1), `${image}/blobs/${layer.digest}`);

    current++;
    const update = await fetch(origin + route, { headers: { "If-None-Match": etag } });
    assert.equal(update.status, 200);
    assert.equal(update.headers.get("etag"), '"1738555507"');
    assert.equal(update.headers.has("last-modified"), false);
    await update.arrayBuffer();
    assert.equal(tokens, 1);
});

test("rejects pagination cycles before requesting a page twice", async (t) => {
    const calls = [];
    const origin = await listen(t, (url) => {
        calls.push(String(url));
        const next = ["?page=2", "?page=3", "?page=2"][calls.length - 1];
        if (!next) throw new Error("Unexpected additional request");
        return Response.json({ tags: [String(timestamp)] }, { headers: { Link: `<${next}>; rel="next"` } });
    }, "reader");
    const response = await fetch(origin + route);
    assert.equal(response.status, 502);
    assert.deepEqual(calls, ["", "?page=2", "?page=3"].map((page) => `${image}/tags/list${page}`));
});

test("HEAD and matching ETags avoid pulling the blob while dates cannot validate a format", async (t) => {
    let downloads = 0;
    const origin = await listen(t, (url) => {
        if (String(url).endsWith("/tags/list")) return Response.json({ tags: [String(timestamp)] });
        if (String(url).includes("/manifests/")) return Response.json(manifest);
        downloads++;
        return new Response(bytes);
    }, "reader");
    const head = await fetch(origin + route, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), String(bytes.length));
    assert.equal(head.headers.get("etag"), etag);
    assert.equal(head.headers.has("vary"), false);
    assert.equal(head.headers.has("last-modified"), false);
    for (const headers of [
        { "If-None-Match": `"old", W/${etag}` },
        { "If-None-Match": "*" },
        { "If-Not-Modified": etag },
    ]) {
        const result = await fetch(origin + route, { headers });
        assert.equal(result.status, 304);
        assert.equal(result.headers.get("etag"), etag);
        assert.equal(result.headers.has("last-modified"), false);
        assert.equal(await result.text(), "");
    }
    assert.equal(downloads, 0);
    for (const headers of [
        { "If-None-Match": '"older"', "If-Not-Modified": etag },
        { "If-Modified-Since": modified },
        { "If-Modified-Since": "Tue, 04 Feb 2025 04:05:06 GMT" },
        { "If-Not-Modified": modified },
        { "If-Not-Modified": String(timestamp) },
        { "If-Not-Modified": `"${timestamp}-legacy"` },
    ]) {
        const result = await fetch(origin + route, { headers });
        assert.equal(result.status, 200);
        assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
    }
    assert.equal(downloads, 6);
});

test("interrupts a streamed download when the registry truncates or corrupts the final chunk", async (t) => {
    let tail;
    const origin = await listen(t, (url) => {
        if (String(url).endsWith("/tags/list")) return Response.json({ tags: [String(timestamp)] });
        if (String(url).includes("/manifests/")) return Response.json(manifest);
        return new Response(new ReadableStream({
            start(controller) {
                controller.enqueue(bytes.subarray(0, 4));
                controller.enqueue(tail);
                controller.close();
            },
        }));
    }, "reader");
    const download = async () => Buffer.from(await (await fetch(origin + route)).arrayBuffer());
    tail = bytes.subarray(4);
    assert.deepEqual(await download(), bytes);
    tail = bytes.subarray(4, 6);
    await assert.rejects(download);
    tail = Buffer.alloc(3);
    await assert.rejects(download);
});

test("rejects ambiguous paths and writes before registry access, and separates missing profiles from upstream failures", async (t) => {
    const calls = [];
    const replies = [
        new Response("unknown package", { status: 404 }),
        Response.json({ tags: ["latest", "invalid"] }),
        new Response("private registry error", { status: 403 }),
        Response.json({ tags: [] }, { headers: { Link: '<https://other.invalid/>; rel="next"' } }),
        Response.json({ tags: [String(timestamp)] }),
        Response.json({ ...manifest, layers: [layer, layer] }),
        Response.json({ tags: [String(timestamp)] }),
        Response.json(manifest),
        new Response("short", { headers: { "Content-Length": "5" } }),
    ];
    const origin = await listen(t, (url) => {
        calls.push(String(url));
        return replies.shift();
    }, "reader");
    for (const path of ["/", "//acme/books/download", "/acme/a%2Fb/download", "/acme/books/download/extra", "/acme/a..b/download"]) {
        assert.equal((await fetch(origin + path)).status, 404);
    }
    const upload = await fetch(origin + route, { method: "PUT", body: bytes });
    assert.equal(upload.status, 405);
    assert.equal(upload.headers.get("allow"), "GET, HEAD");
    assert.equal(calls.length, 0);
    for (const status of [404, 404, 502, 502, 502, 502]) {
        const result = await fetch(origin + route);
        assert.equal(result.status, status);
        assert.equal(result.headers.get("cache-control"), "no-store");
        assert.equal(result.headers.get("etag"), null);
        assert.equal(await result.text(), "");
    }
    assert.ok(calls.every((url) => url.startsWith(image + "/")));
    assert.equal(replies.length, 0);
});
