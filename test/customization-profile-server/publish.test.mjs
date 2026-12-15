import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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
    writeFileSync(join(directory, "manifest.json"), JSON.stringify({
        version: 1, title: "Books", description: "Test", identifier: "urn:example:books", created, modified, theme,
    }));
    execFileSync(process.execPath, [
        cli, "pack", "--input", directory, "--output", input, "--public-key", publicKey, "--private-key", privateKey,
    ]);
    const args = ["--customer", "acme", "--profile", "my-books", "--input", input, "--public-key", publicKey];
    return { args, input, publicKey };
}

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
