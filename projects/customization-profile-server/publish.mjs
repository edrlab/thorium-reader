import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isValidName, PROFILE_MEDIA_TYPE, validateRegistry } from "./registry.mjs";

const cli = fileURLToPath(new URL("../../scripts/thorium-profile.cjs", import.meta.url));
const usage = `Usage:
  node publish.mjs --customer <customer> --profile <profile> --input <file.thorium> [--legacy-input <legacy.thorium>] --public-key <public.pem>

Set PROFILE_REGISTRY to LOCATION-docker.pkg.dev/PROJECT/REPOSITORY and authenticate ORAS before publishing.`;

export function publishProfile(args, registry, runOras = execFileSync) {
    const { values } = parseArgs({
        args,
        options: {
            customer: { type: "string" },
            profile: { type: "string" },
            input: { type: "string" },
            "legacy-input": { type: "string" },
            "public-key": { type: "string" },
            help: { type: "boolean", short: "h" },
        },
    });
    if (values.help) {
        console.log(usage);
        return;
    }
    const { customer, profile, input, "legacy-input": legacyInput } = values;
    if (!isValidName(customer) || !isValidName(profile) || !values["public-key"] ||
        !input || extname(input).toLowerCase() !== ".thorium" ||
        (legacyInput !== undefined && extname(legacyInput).toLowerCase() !== ".thorium")) {
        throw new Error(usage);
    }
    validateRegistry(registry);

    // Keep the verified bytes stable even if a build replaces the original during publication.
    const directory = mkdtempSync(join(tmpdir(), "thorium-publish-"));
    try {
        const current = "profile.thorium";
        const legacy = "profile.legacy.thorium";
        copyFileSync(input, join(directory, current));
        const verify = [
            cli, "verify", "--input", join(directory, current), "--public-key", resolve(values["public-key"]), "--print-timestamp",
        ];
        if (legacyInput) {
            copyFileSync(legacyInput, join(directory, legacy));
            verify.push("--legacy-input", join(directory, legacy));
        }
        const timestamp = execFileSync(process.execPath, verify, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
        const modified = Date.parse(timestamp.trim());
        if (!Number.isFinite(modified) || modified < 1000 || modified > Date.now()) {
            throw new Error("The signed profile timestamp must be a positive Unix second and cannot be in the future.");
        }
        const tag = Math.floor(modified / 1000);
        function push(file, release) {
            runOras("oras", [
                "push", "--image-spec", "v1.1", "--artifact-type", PROFILE_MEDIA_TYPE,
                `${registry}/${customer}/${profile}:${release}`, `${file}:${PROFILE_MEDIA_TYPE}`,
            ], { cwd: directory, stdio: "inherit" });
        }
        // The numeric tag makes this release visible to both client generations.
        if (legacyInput) push(legacy, `${tag}-legacy`);
        push(current, tag);
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
}

if (import.meta.main) {
    try {
        publishProfile(process.argv.slice(2), process.env.PROFILE_REGISTRY);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
