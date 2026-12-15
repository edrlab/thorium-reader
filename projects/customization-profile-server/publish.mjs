import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isValidName, PROFILE_MEDIA_TYPE, validateRegistry } from "./registry.mjs";

const cli = fileURLToPath(new URL("../../scripts/thorium-profile.cjs", import.meta.url));
const usage = `Usage:
  node publish.mjs --customer <customer> --profile <profile> --input <file.thorium> --public-key <public.pem>

Set PROFILE_REGISTRY to LOCATION-docker.pkg.dev/PROJECT/REPOSITORY and authenticate ORAS before publishing.`;

export function publishProfile(args, registry, runOras = execFileSync) {
    const { values } = parseArgs({
        args,
        options: {
            customer: { type: "string" },
            profile: { type: "string" },
            input: { type: "string" },
            "public-key": { type: "string" },
            help: { type: "boolean", short: "h" },
        },
    });
    if (values.help) {
        console.log(usage);
        return;
    }
    const { customer, profile, input } = values;
    if (!isValidName(customer) || !isValidName(profile) || !values["public-key"] ||
        !input || extname(input).toLowerCase() !== ".thorium") {
        throw new Error(usage);
    }
    validateRegistry(registry);

    // Keep the verified bytes stable even if a build replaces the original during publication.
    const directory = mkdtempSync(join(tmpdir(), "thorium-publish-"));
    try {
        const archive = join(directory, "profile.thorium");
        copyFileSync(input, archive);
        const timestamp = execFileSync(process.execPath, [
            cli, "verify", "--input", archive, "--public-key", resolve(values["public-key"]), "--print-timestamp",
        ], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
        const modified = Date.parse(timestamp.trim());
        if (!Number.isFinite(modified) || modified < 1000 || modified > Date.now()) {
            throw new Error("The signed profile timestamp must be a positive Unix second and cannot be in the future.");
        }
        const tag = Math.floor(modified / 1000);
        runOras("oras", [
            "push", "--image-spec", "v1.1", "--artifact-type", PROFILE_MEDIA_TYPE,
            `${registry}/${customer}/${profile}:${tag}`, `profile.thorium:${PROFILE_MEDIA_TYPE}`,
        ], { cwd: directory, stdio: "inherit" });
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
