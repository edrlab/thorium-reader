import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ZipFile } from "yazl";
import { publishProfile } from "../../projects/customization-profile-server/publish.mjs";
import { PROFILE_MEDIA_TYPE } from "../../projects/customization-profile-server/registry.mjs";

const registry = "europe-west1-docker.pkg.dev/example-project/profiles";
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
        links: [{ rel: "self", href: "https://profiles.example.org/acme/my-books/download" }],
        images: [{ href: "logo.svg" }],
    };
    writeFileSync(join(directory, "logo.svg"), "123456789");
    writeFileSync(join(directory, "manifest.json"), JSON.stringify(manifest));
    execFileSync(process.execPath, [
        cli, "pack", "--input", directory, "--output", input, "--public-key", publicKey, "--private-key", privateKey,
    ]);
    const args = ["--customer", "acme", "--profile", "my-books", "--input", input, "--public-key", publicKey];
    return { args, input, publicKey, privateKey, manifest, legacy: join(directory, "legacy profile.thorium") };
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

test("publishes verified snapshots with the legacy tag first and the numeric release last", async (t) => {
    const pair = signedProfile(t, "2025-02-03T04:05:06.789Z");
    await writeLegacy(pair, { modified: "2025-02-03T05:05:06.789+01:00" });
    const args = [...pair.args, "--legacy-input", pair.legacy];
    const calls = [];
    assert.throws(() => publishProfile(args, registry, (_cmd, params) => {
        calls.push(params.at(-2));
        throw new Error("upload failed");
    }), /upload failed/);
    assert.deepEqual(calls, [`${registry}/acme/my-books:1738555506-legacy`]);

    const original = [readFileSync(pair.legacy), readFileSync(pair.input)];
    const tags = [];
    publishProfile(args, registry, (command, params, { cwd }) => {
        const index = tags.length;
        const name = index === 0 ? "profile.legacy.thorium" : "profile.thorium";
        assert.equal(command, "oras");
        assert.equal(params.at(-1), `${name}:${PROFILE_MEDIA_TYPE}`);
        tags.push(params.at(-2));
        writeFileSync(pair.legacy, "replacement");
        writeFileSync(pair.input, "replacement");
        assert.deepEqual(readFileSync(join(cwd, name)), original[index]);
    });
    assert.deepEqual(tags, [`${registry}/acme/my-books:1738555506-legacy`, `${registry}/acme/my-books:1738555506`]);
});

test("rejects mismatched, mislabeled and damaged companions before any upload", async (t) => {
    const pair = signedProfile(t);
    const push = t.mock.fn();
    const publish = (legacy) => publishProfile([...pair.args, "--legacy-input", legacy], registry, push);
    assert.throws(() => publish(pair.input), /Expected a legacy CRC32/);
    for (const changes of [
        { identifier: "urn:example:other" },
        { modified: "2024-06-07T08:09:10.001Z" },
        { links: [{ rel: "self", href: "https://profiles.example.org/other" }] },
    ]) {
        await writeLegacy(pair, changes);
        assert.throws(() => publish(pair.legacy), /same identifier, timestamp and self URL/);
    }
    await writeLegacy(pair, {}, "changed resource");
    assert.throws(() => publish(pair.legacy), /contentHash mismatch/);
    const other = signedProfile(t);
    await writeLegacy({ ...pair, privateKey: other.privateKey });
    assert.throws(() => publish(pair.legacy), /Invalid legacy profile signature/);
    await writeLegacy(other);
    assert.throws(() => publish(other.legacy), /Invalid legacy profile signature/);
    assert.equal(push.mock.callCount(), 0);
});

test("publishes the verified archive with the signed modification or creation time as its only tag", (t) => {
    for (const modified of ["2025-02-03T04:05:06.789+02:00", undefined]) {
        const { args, input } = signedProfile(t, modified);
        const original = readFileSync(input);
        let snapshot;
        publishProfile(args, registry, (command, parameters, { cwd }) => {
            assert.equal(command, "oras");
            assert.deepEqual(parameters, [
                "push", "--image-spec", "v1.1", "--artifact-type", PROFILE_MEDIA_TYPE,
                `${registry}/acme/my-books:${Math.floor(Date.parse(modified ?? created) / 1000)}`,
                `profile.thorium:${PROFILE_MEDIA_TYPE}`,
            ]);
            writeFileSync(input, "another build");
            snapshot = join(cwd, "profile.thorium");
            assert.deepEqual(readFileSync(snapshot), original);
        });
        assert.ok(snapshot);
        assert.equal(existsSync(snapshot), false);
    }
});

test("rejects unsafe routes, untrusted signatures and future releases before pushing", (t) => {
    const { args, publicKey } = signedProfile(t, "2099-01-02T03:04:05Z");
    const push = t.mock.fn();
    assert.throws(() => publishProfile(args.with(1, "../other"), registry, push), /Usage/);
    assert.throws(() => publishProfile(args, registry, push), /future/);
    const other = generateKeyPairSync("ec", { namedCurve: "secp521r1" });
    writeFileSync(publicKey, other.publicKey.export({ type: "spki", format: "pem" }));
    assert.throws(() => publishProfile(args, registry, push), /public key does not match/);
    assert.equal(push.mock.callCount(), 0);
});
