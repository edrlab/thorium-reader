import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer, json } from "node:stream/consumers";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { openPromise } from "yauzl";
import { ZipFile } from "yazl";
import { publishProfile } from "../../projects/customization-profile-server/publish.mjs";
import { remoteBucket } from "../../projects/customization-profile-server/r2.mjs";
import { mf } from "./local.mjs";

after(() => mf.dispose());
const root = fileURLToPath(new URL("../../", import.meta.url));
const cli = join(root, "scripts/thorium-profile.cjs");
const created = "2024-06-07T08:09:10Z";

function signedProfile(t, modified) {
    const directory = mkdtempSync(join(tmpdir(), "thorium test publish-"));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const input = join(directory, "-my profile.thorium");
    const publicKey = join(directory, "public.pem");
    const privateKey = join(directory, "private.pem");
    const keys = generateKeyPairSync("ec", { namedCurve: "secp521r1" });
    writeFileSync(publicKey, keys.publicKey.export({ type: "spki", format: "pem" }));
    writeFileSync(privateKey, keys.privateKey.export({ type: "pkcs8", format: "pem" }));
    const { theme } = JSON.parse(readFileSync(join(root, "test/customization/profile/thorium_university_press/manifest.json")));
    const manifest = {
        version: 1, title: "Books", description: "Test", identifier: "urn:example:books", created, modified, theme,
        links: [{ rel: "self", href: "https://profiles.example.org/customer/acme/profile/my-books/download" }],
        images: [{ href: "logo.svg" }],
    };
    writeFileSync(join(directory, "logo.svg"), "123456789");
    writeFileSync(join(directory, "manifest.json"), JSON.stringify(manifest));
    execFileSync(process.execPath, [
        cli, "pack", "--input", directory, "--output", input, "--public-key", publicKey, "--private-key", privateKey,
    ]);
    const args = { customer: "acme", profile: "my-books", input, "public-key": publicKey };
    return { args, directory, input, publicKey, privateKey, manifest, legacy: join(directory, "legacy profile.thorium") };
}

async function writeLegacy({ manifest, privateKey, publicKey, legacy }, changes = {}, resource = "123456789") {
    const payload = {
        ...manifest,
        contentHash: createHash("sha1").update("|cbf43926|").digest("hex"),
        ...changes,
    };
    const signature = {
        key: readFileSync(publicKey, "utf8"),
        algorithm: "https://www.w3.org/2008/xmlsec/namespaces.html#ECKeyValue",
        value: sign("sha256", Buffer.from(JSON.stringify(payload)), readFileSync(privateKey)).toString("hex"),
    };
    const zip = new ZipFile();
    zip.addBuffer(Buffer.from(resource), "logo.svg");
    zip.addBuffer(Buffer.from(JSON.stringify({ ...payload, signature })), "manifest.json");
    zip.end();
    writeFileSync(legacy, await buffer(zip.outputStream));
}

test("publishes both signed formats from a folder and verifies the pair downloaded from the Worker", async (t) => {
    const bucket = await mf.getR2Bucket("PROFILES");
    const { directory, manifest, privateKey, publicKey } = signedProfile(t);
    const url = "https://profiles.example.org/customer/press/profile/catalog/download";
    const args = {
        customer: "press", profile: "catalog", input: directory, "from-folder": true,
        "private-key": privateKey, "public-key": publicKey, "base-url": "https://profiles.example.org/",
    };
    for (const base of [undefined, "https://user:password@example.org", "https://example.org/?q=1", "https://example.org/#id", "file:///test"]) {
        await assert.rejects(publishProfile({ ...args, "base-url": base }, bucket), /--base-url/);
    }
    await assert.rejects(publishProfile({ ...args, "private-key": signedProfile(t).privateKey }, bucket), /keys do not match/);
    assert.equal((await mf.dispatchFetch(url)).status, 404);

    await publishProfile(args, bucket);
    assert.equal(readFileSync(join(directory, "manifest.json"), "utf8"), JSON.stringify(manifest));
    const current = join(directory, "downloaded.thorium");
    const legacy = join(directory, "downloaded.legacy.thorium");
    for (const [file, version] of [[current, "3.6.0"], [legacy, "3.5.1"]]) {
        const response = await mf.dispatchFetch(url, { headers: { "User-Agent": `EDRLab.ThoriumReader/${version}` } });
        assert.equal(response.status, 200);
        writeFileSync(file, Buffer.from(await response.arrayBuffer()));
        const zip = await openPromise(file, { autoClose: false });
        try {
            const selfUrls = [];
            for await (const entry of zip.eachEntry()) {
                if (entry.fileName !== "manifest.json") continue;
                const { links } = await json(await zip.openReadStreamPromise(entry));
                selfUrls.push(...links.filter((link) => link.rel === "self").map((link) => link.href));
            }
            assert.deepEqual(selfUrls, [url]);
        } finally {
            zip.close();
        }
    }
    const date = execFileSync(process.execPath, [
        cli, "verify", "--input", current, "--legacy-input", legacy, "--public-key", publicKey, "--print-timestamp",
    ], { encoding: "utf8" });
    assert.equal(date.trim(), created);
});

test("publishes only complete snapshots and cannot roll back or replace a release in the same second", async (t) => {
    const bucket = await mf.getR2Bucket("PROFILES");
    const key = "acme/my-books/latest.json";
    const first = signedProfile(t);
    const previous = await publishProfile(first.args, bucket);
    assert.equal(previous.timestamp, Date.parse(created) / 1000);
    const pair = signedProfile(t, "2025-02-03T04:05:06.789Z");
    await writeLegacy(pair, { modified: "2025-02-03T05:05:06.789+01:00" });
    const args = { ...pair.args, "legacy-input": pair.legacy };
    const original = readFileSync(pair.input);
    const originalLegacy = readFileSync(pair.legacy);
    await assert.rejects(publishProfile(args, {
        get: (name) => bucket.get(name),
        async put(name, body, options) {
            if (!name.includes("-legacy-")) throw new Error("upload failed");
            return bucket.put(name, body, options);
        },
    }), /upload failed/);
    assert.deepEqual(await (await bucket.get(key)).json(), previous);

    const published = await publishProfile(args, {
        async get(name) {
            writeFileSync(pair.input, "replacement");
            writeFileSync(pair.legacy, "replacement");
            return bucket.get(name);
        },
        put: (...params) => bucket.put(...params),
    });
    assert.deepEqual(published, {
        timestamp: 1738555506,
        current: createHash("sha256").update(original).digest("hex"),
        legacy: createHash("sha256").update(originalLegacy).digest("hex"),
    });
    const sameSecond = signedProfile(t, "2025-02-03T04:05:06.999Z");
    for (const { args: older } of [first, sameSecond]) {
        await assert.rejects(publishProfile(older, bucket), /later Unix second/);
    }
    assert.deepEqual(await (await bucket.get(key)).json(), published);
});

test("a conflicting object from a partial upload never becomes visible", async (t) => {
    const bucket = await mf.getR2Bucket("PROFILES");
    const { args, input } = signedProfile(t);
    const digest = createHash("sha256").update(readFileSync(input)).digest("hex");
    await bucket.put(`acme/partial/${Date.parse(created) / 1000}-${digest}.thorium`, "damaged");
    await assert.rejects(publishProfile({ ...args, profile: "partial" }, bucket), /Conflicting archive/);
    assert.equal(await bucket.get("acme/partial/latest.json"), null);
});

test("a stale publisher cannot overwrite a concurrent first publication or update", async (t) => {
    const bucket = await mf.getR2Bucket("PROFILES");
    const key = "acme/race/latest.json";
    const { args } = signedProfile(t, "2025-02-03T04:05:06Z");
    for (const timestamp of [1700000000, 1700000001]) {
        const winner = { timestamp, current: "a".repeat(64) };
        await assert.rejects(publishProfile({ ...args, profile: "race" }, {
            get: (name) => bucket.get(name),
            async put(name, body, options) {
                if (name === key) await bucket.put(key, JSON.stringify(winner));
                return bucket.put(name, body, options);
            },
        }), /Another publisher/);
        assert.deepEqual(await (await bucket.get(key)).json(), winner);
    }
});

test("signs conditional S3 requests for the private bucket and forwards the archive checksum", async (t) => {
    const { args, input } = signedProfile(t);
    const bytes = readFileSync(input);
    const account = "a".repeat(32);
    const bucket = remoteBucket({ CLOUDFLARE_ACCOUNT_ID: account, R2_ACCESS_KEY_ID: "test", R2_SECRET_ACCESS_KEY: "secret" });
    const previous = { timestamp: 1600000000, current: "f".repeat(64) };
    const calls = [];
    t.mock.method(globalThis, "fetch", async (request) => {
        const { method, headers, url } = request;
        assert.match(headers.get("authorization"), /^AWS4-HMAC-SHA256 Credential=test\/\d+\/auto\/s3\/aws4_request,/);
        assert.ok(url.startsWith(`https://${account}.r2.cloudflarestorage.com/thorium-profiles/acme/my-books/`));
        calls.push(method);
        if (method === "GET") return Response.json(previous, { headers: { ETag: '"previous"' } });
        if (url.endsWith("/latest.json")) {
            assert.equal(headers.get("If-Match"), '"previous"');
            assert.equal((await request.json()).current, createHash("sha256").update(bytes).digest("hex"));
            return new Response(null, { status: 412 });
        }
        assert.equal(headers.get("If-None-Match"), "*");
        assert.equal(headers.get("x-amz-checksum-sha256"), createHash("sha256").update(bytes).digest("base64"));
        assert.deepEqual(Buffer.from(await request.arrayBuffer()), bytes);
        return new Response(null);
    });
    await assert.rejects(publishProfile(args, bucket), /Another publisher/);
    assert.deepEqual(calls, ["GET", "PUT", "PUT"]);
});

test("rejects mismatched, mislabeled and damaged companions before any upload", async (t) => {
    const pair = signedProfile(t);
    const bucket = { get: t.mock.fn(), put: t.mock.fn() };
    const publish = (legacy) => publishProfile({ ...pair.args, "legacy-input": legacy }, bucket);
    await assert.rejects(publish(pair.input), /Expected a legacy CRC32/);
    for (const changes of [
        { identifier: "urn:example:other" },
        { modified: "2024-06-07T08:09:10.001Z" },
        { links: [{ rel: "self", href: "https://profiles.example.org/other" }] },
    ]) {
        await writeLegacy(pair, changes);
        await assert.rejects(publish(pair.legacy), /same identifier, timestamp and self URL/);
    }
    await writeLegacy(pair, {}, "changed resource");
    await assert.rejects(publish(pair.legacy), /contentHash mismatch/);
    const other = signedProfile(t);
    await writeLegacy({ ...pair, privateKey: other.privateKey });
    await assert.rejects(publish(pair.legacy), /Invalid legacy profile signature/);
    await writeLegacy(other);
    await assert.rejects(publish(other.legacy), /Invalid legacy profile signature/);
    assert.equal(bucket.get.mock.callCount(), 0);
    assert.equal(bucket.put.mock.callCount(), 0);
});

test("rejects unsafe routes, untrusted signatures and future releases before writing", async (t) => {
    const { args, publicKey } = signedProfile(t, "2099-01-02T03:04:05Z");
    const bucket = { put: t.mock.fn() };
    await assert.rejects(publishProfile({ ...args, customer: "../other" }, bucket), /Usage/);
    await assert.rejects(publishProfile(args, bucket), /future/);
    const other = generateKeyPairSync("ec", { namedCurve: "secp521r1" });
    writeFileSync(publicKey, other.publicKey.export({ type: "spki", format: "pem" }));
    await assert.rejects(publishProfile(args, bucket), /public key does not match/);
    assert.equal(bucket.put.mock.callCount(), 0);
});
