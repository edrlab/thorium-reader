import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { publishProfile } from "../../projects/customization-profile-server/publish.mjs";
import { mf } from "./local.mjs";

const origin = "https://profiles.example.org";
const prefix = "acme/my_books";
const url = `${origin}/customer/acme/profile/my_books/download`;
const input = fileURLToPath(new URL("../customization/profile/francis.thorium", import.meta.url));
const legacyInput = fileURLToPath(new URL("../customization/profile/francis.legacy.thorium", import.meta.url));
const current = readFileSync(input);
const legacy = readFileSync(legacyInput);
const iso = "2025-11-28T12:18:00.000Z";
const timestamp = Date.parse(iso) / 1000;
const release = {
    timestamp,
    current: createHash("sha256").update(current).digest("hex"),
    legacy: createHash("sha256").update(legacy).digest("hex"),
};
const etag = `"${timestamp}"`;
const legacyTag = `"${timestamp}-legacy"`;
const legacyAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
    "EDRLab.ThoriumReader/3.5.1 Chrome/146.0.7680.216 Electron/41.10.7 Safari/537.36";

let bucket;
before(async () => {
    bucket = await mf.getR2Bucket("PROFILES");
    const published = await publishProfile({
        customer: "acme", profile: "my_books", input, "legacy-input": legacyInput,
        "public-key": fileURLToPath(new URL("../../resources/customization-profile-keys/dev/public.pem", import.meta.url)),
    }, bucket);
    assert.deepEqual(published, release);
});
after(() => mf.dispose());

test("streams the release selected by the Thorium product token and accepts ISO validators only before 3.6", async () => {
    const legacyAgents = ["2.12.0", "3.0.0", "3.4.9", "3.5", "3.5.1", "3.5.10", "3.5.1-beta.1"]
        .map((version) => legacyAgent.replace("3.5.1", version));
    const currentAgents = [
        undefined, "thorium-desktop", "OtherEDRLab.ThoriumReader/3.5.1", "EDRLab.ThoriumReader/3.5.1oops",
        "EDRLab.ThoriumReader/3.6.0-beta.1", "EDRLab.ThoriumReader/3.6.0", "EDRLab.ThoriumReader/3.10.0",
        "EDRLab.ThoriumReader/4.0.0",
    ];
    for (const agent of [...legacyAgents, ...currentAgents]) {
        const old = legacyAgents.includes(agent);
        const headers = agent ? { "User-Agent": agent } : {};
        const response = await mf.dispatchFetch(url, { headers });
        assert.equal(response.status, 200, agent);
        assert.equal(response.headers.get("etag"), old ? legacyTag : etag);
        assert.equal(response.headers.get("content-type"), "application/vnd.edrlab.thorium+zip");
        assert.equal(response.headers.get("content-disposition"), 'attachment; filename="my_books.thorium"');
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), old ? legacy : current);

        const update = await mf.dispatchFetch(url, { headers: { ...headers, "If-None-Match": iso } });
        assert.equal(update.status, old ? 304 : 200, agent);
        assert.deepEqual(Buffer.from(await update.arrayBuffer()), old ? Buffer.alloc(0) : current);
    }
});

test("revalidates each format independently on GET and HEAD even when the release dates match", async () => {
    for (const [agent, selected, other, bytes] of [
        ["EDRLab.ThoriumReader/3.6.0", etag, legacyTag, current],
        [legacyAgent, legacyTag, etag, legacy],
    ]) {
        for (const [method, conditions, status] of [
            ["HEAD", {}, 200],
            ["HEAD", { "If-None-Match": selected }, 304],
            ["GET", { "If-None-Match": `"old", W/${selected}` }, 304],
            ["GET", { "If-None-Match": "*" }, 304],
            ["GET", { "If-Not-Modified": selected }, 304],
            ["GET", { "If-None-Match": other, "If-Not-Modified": selected }, 200],
            ["GET", { "If-None-Match": "2025-11-28T12:17:59.999Z" }, 200],
            ["GET", { "If-Modified-Since": new Date(iso).toUTCString() }, 200],
            ["GET", { "If-Not-Modified": String(timestamp) }, 200],
            ["GET", { "If-Not-Modified": other }, 200],
        ]) {
            const headers = { "User-Agent": agent, ...conditions };
            const response = await mf.dispatchFetch(url, { method, headers });
            assert.equal(response.status, status);
            assert.equal(response.headers.get("etag"), selected);
            assert.equal(response.headers.get("cache-control"), "public, no-cache");
            assert.equal(response.headers.has("last-modified"), false);
            assert.equal(response.headers.has("vary"), false);
            if (status === 200) assert.equal(response.headers.get("content-length"), String(bytes.length));
            const expected = method === "GET" && status === 200 ? bytes : Buffer.alloc(0);
            assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
        }
    }
});

test("only latest.json promotes a release and legacy clients never fall back to another release", async () => {
    const path = "another/my_books";
    const download = `${origin}/customer/another/profile/my_books/download?version=${timestamp}`;
    const next = timestamp + 1;
    await bucket.put(`${path}/${timestamp}-${release.current}.thorium`, current, { sha256: release.current });
    await bucket.put(`${path}/${timestamp}-legacy-${release.legacy}.thorium`, legacy, { sha256: release.legacy });
    await bucket.put(`${path}/${next}-${release.current}.thorium`, current, { sha256: release.current });
    assert.equal((await mf.dispatchFetch(download)).status, 404);
    await bucket.put(`${path}/latest.json`, JSON.stringify(release));
    const before = await mf.dispatchFetch(download, { method: "HEAD" });
    assert.equal(before.headers.get("etag"), etag);
    await bucket.put(`${path}/latest.json`, JSON.stringify({ timestamp: next, current: release.current }));
    const update = await mf.dispatchFetch(download, { headers: { "If-None-Match": etag } });
    assert.equal(update.status, 200);
    assert.equal(update.headers.get("etag"), `"${next}"`);
    assert.deepEqual(Buffer.from(await update.arrayBuffer()), current);
    for (const conditions of [{}, { "If-None-Match": "*" }, { "If-None-Match": new Date(next * 1000).toISOString() }]) {
        const headers = { "User-Agent": legacyAgent, ...conditions };
        const result = await mf.dispatchFetch(download, { headers });
        assert.equal(result.status, 404);
        assert.equal(result.headers.get("cache-control"), "no-store");
        assert.match(await result.text(), /Legacy CRC32 profile package unavailable/);
    }
});

test("rejects ambiguous routes and client uploads, and never exposes R2 keys", async () => {
    for (const path of ["/", `/${prefix}/download`, "/customer//profile/my_books/download", "/customer/acme/profile//download",
        "/customer/acme/profile/a%2Fb/download", "/customer/acme/profile/my_books/download/extra",
        "/customer/acme/profile/a..b/download", `/${prefix}/latest.json`, `/${prefix}/${timestamp}-${release.current}.thorium`]) {
        const response = await mf.dispatchFetch(origin + path);
        assert.equal(response.status, 404, path);
        assert.equal(response.headers.get("cache-control"), "no-store");
    }
    const upload = await mf.dispatchFetch(url, { method: "PUT", body: legacy });
    assert.equal(upload.status, 405);
    assert.equal(upload.headers.get("allow"), "GET, HEAD");
});

test("fails closed on malformed release metadata and mismatched R2 checksums", async () => {
    const path = "acme/broken";
    await bucket.put(`${path}/${timestamp}-${release.current}.thorium`, legacy, { sha256: release.legacy });
    for (const metadata of [
        "{", JSON.stringify({ ...release, current: "../other" }), JSON.stringify({ ...release, timestamp: 9999999999 }),
        JSON.stringify(release),
    ]) {
        await bucket.put(`${path}/latest.json`, metadata);
        const response = await mf.dispatchFetch(`${origin}/customer/acme/profile/broken/download`);
        assert.equal(response.status, 502);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(response.headers.has("etag"), false);
        assert.equal(await response.text(), "");
    }
});
