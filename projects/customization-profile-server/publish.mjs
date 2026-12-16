import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { openAsBlob } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { remoteBucket } from "./r2.mjs";
import { archiveKey, isValidName, PROFILE_MEDIA_TYPE, validateRelease } from "./release.mjs";

const cli = fileURLToPath(new URL("../../scripts/thorium-profile.cjs", import.meta.url));
const usage = `Usage:
  node publish.mjs --from-folder (--local | --remote --base-url <url>) --customer <customer> --profile <profile> --input <directory> --private-key <private.pem> --public-key <public.pem>
  Local deployments default to --base-url http://127.0.0.1:8787.
  node publish.mjs (--local | --remote) --customer <customer> --profile <profile> --input <file.thorium> [--legacy-input <legacy.thorium>] --public-key <public.pem>`;

async function checksum(stream) {
    const hash = createHash("sha256");
    for await (const chunk of stream) hash.update(chunk);
    return hash.digest("hex");
}

async function uploadArchive(bucket, prefix, tag, file) {
    const body = await openAsBlob(file);
    const sha256 = await checksum(body.stream());
    const key = archiveKey(prefix, tag, sha256);
    const stored = await bucket.put(key, body, {
        sha256,
        onlyIf: new Headers({ "If-None-Match": "*" }),
        httpMetadata: { contentType: PROFILE_MEDIA_TYPE },
    });
    // Reuse an interrupted upload only when the stored bytes match this snapshot.
    if (!stored) {
        const existing = await bucket.get(key);
        if (!existing || await checksum(existing.body) !== sha256) {
            throw new Error(`Conflicting archive at ${key}`);
        }
    }
    return sha256;
}

export async function publishProfile({
    customer, profile, input, "from-folder": fromFolder, "legacy-input": legacyInput,
    "private-key": privateKey, "public-key": publicKey, "base-url": baseUrl, local,
}, bucket) {
    if (!isValidName(customer) || !isValidName(profile) || !publicKey || !input) throw new Error(usage);
    let selfUrl;
    if (fromFolder) {
        if (!privateKey || legacyInput !== undefined) throw new Error(usage);
        const base = URL.parse(baseUrl ?? (local ? "http://127.0.0.1:8787" : ""));
        if (!base || !["http:", "https:"].includes(base.protocol) || base.username || base.password || /[?#]/.test(base.href)) {
            throw new Error("Provide --base-url as an HTTP(S) URL without credentials, query or fragment");
        }
        base.pathname = `${base.pathname.replace(/\/+$/, "")}/customer/${customer}/profile/${profile}/download`;
        selfUrl = base.href;
    } else if (privateKey !== undefined || baseUrl !== undefined || extname(input).toLowerCase() !== ".thorium" ||
        (legacyInput !== undefined && extname(legacyInput).toLowerCase() !== ".thorium")) {
        throw new Error(usage);
    }

    const paired = fromFolder || legacyInput !== undefined;
    // Verify and upload the same temporary files even if a build replaces the originals.
    const directory = await mkdtemp(join(tmpdir(), "thorium-publish-"));
    try {
        const current = join(directory, "profile.thorium");
        const legacy = join(directory, "profile.legacy.thorium");
        if (fromFolder) {
            const pack = [
                cli, "pack", "--input", resolve(input), "--private-key", resolve(privateKey), "--public-key", resolve(publicKey),
                "--self-url", selfUrl,
            ];
            execFileSync(process.execPath, [...pack, "--output", current], { stdio: "pipe" });
            execFileSync(process.execPath, [...pack, "--legacy", "--output", legacy], { stdio: "pipe" });
        } else {
            await copyFile(input, current);
            if (paired) await copyFile(legacyInput, legacy);
        }
        const verify = [cli, "verify", "--input", current, "--public-key", resolve(publicKey), "--print-timestamp"];
        if (paired) verify.push("--legacy-input", legacy);
        const date = execFileSync(process.execPath, verify, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
        const modified = Date.parse(date.trim());
        if (!Number.isFinite(modified) || modified < 1000 || modified > Date.now()) {
            throw new Error("The signed profile timestamp must be a positive Unix second and cannot be in the future.");
        }
        const timestamp = Math.floor(modified / 1000);
        const prefix = `${customer}/${profile}`;
        const key = `${prefix}/latest.json`;
        const previous = await bucket.get(key);
        if (previous && timestamp <= validateRelease(await previous.json()).timestamp) {
            throw new Error("Advance modified to a later Unix second before publishing");
        }

        const release = { timestamp };
        if (paired) release.legacy = await uploadArchive(bucket, prefix, `${timestamp}-legacy`, legacy);
        release.current = await uploadArchive(bucket, prefix, timestamp, current);

        // Publish the entire pair in one conditional write. A concurrent publisher must never be overwritten.
        const updated = await bucket.put(key, JSON.stringify(release), {
            onlyIf: new Headers(previous ? { "If-Match": previous.httpEtag } : { "If-None-Match": "*" }),
            httpMetadata: { contentType: "application/json" },
        });
        if (!updated) throw new Error("Another publisher updated this profile. Check the latest release before retrying.");
        return release;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

async function main() {
    const { values } = parseArgs({
        options: {
            customer: { type: "string" },
            profile: { type: "string" },
            input: { type: "string" },
            "from-folder": { type: "boolean" },
            "base-url": { type: "string" },
            "private-key": { type: "string" },
            "legacy-input": { type: "string" },
            "public-key": { type: "string" },
            local: { type: "boolean" },
            remote: { type: "boolean" },
            help: { type: "boolean", short: "h" },
        },
    });
    if (values.help) {
        console.log(usage);
        return;
    }
    if (values.local === values.remote) throw new Error(usage);
    let proxy;
    try {
        if (values.local) {
            const { getPlatformProxy } = await import("wrangler");
            proxy = await getPlatformProxy({
                configPath: join(import.meta.dirname, "wrangler.json"),
                persist: { path: join(import.meta.dirname, ".wrangler/state/v3") },
                remoteBindings: false,
            });
        }
        const bucket = values.local ? proxy.env.PROFILES : remoteBucket(process.env);
        const release = await publishProfile(values, bucket);
        console.log(`Published ${values.customer}/${values.profile} at ${release.timestamp} (${values.local ? "local" : "remote"})`);
    } finally {
        await proxy?.dispose();
    }
}

if (import.meta.main) {
    main().catch((error) => {
        console.error(error.stderr?.toString().trim() || error.message);
        process.exitCode = 1;
    });
}
