import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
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

async function listen(t, request, accessToken) {
    const server = createProfileServer({ registry, request, accessToken });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    return `http://127.0.0.1:${server.address().port}`;
}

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
    assert.equal(response.headers.get("last-modified"), modified);
    assert.equal(response.headers.get("cache-control"), "public, no-cache");
    assert.equal(response.headers.get("content-type"), "application/vnd.edrlab.thorium+zip");
    assert.equal(response.headers.get("content-disposition"), 'attachment; filename="my_books.thorium"');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    assert.equal(calls.at(-1), `${image}/blobs/${layer.digest}`);

    current++;
    const update = await fetch(origin + route, { headers: { "If-None-Match": etag } });
    assert.equal(update.status, 200);
    assert.equal(update.headers.get("etag"), '"1738555507"');
    assert.equal(update.headers.get("last-modified"), "Mon, 03 Feb 2025 04:05:07 GMT");
    await update.arrayBuffer();
    assert.equal(tokens, 1);
});

test("HEAD and conditional requests avoid pulling the blob and give If-None-Match precedence", async (t) => {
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
    for (const headers of [
        { "If-None-Match": `"old", W/${etag}` },
        { "If-None-Match": "*" },
        { "If-Modified-Since": modified },
        { "If-Modified-Since": "Tue, 04 Feb 2025 04:05:06 GMT" },
        { "If-Not-Modified": etag },
        { "If-Not-Modified": modified },
    ]) {
        const result = await fetch(origin + route, { headers });
        assert.equal(result.status, 304);
        assert.equal(result.headers.get("etag"), etag);
        assert.equal(result.headers.get("last-modified"), modified);
        assert.equal(await result.text(), "");
    }
    assert.equal(downloads, 0);
    for (const headers of [
        { "If-None-Match": '"older"', "If-Modified-Since": modified },
        { "If-Modified-Since": "Mon, 03 Feb 2025 04:05:05 GMT" },
        { "If-Modified-Since": "9999" },
    ]) {
        const result = await fetch(origin + route, { headers });
        assert.equal(result.status, 200);
        assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
    }
    assert.equal(downloads, 3);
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
