import { parseArgs } from "node:util";
import { packProfile, readPublicKey, verifyProfile } from "#profile-cli/profile";

const usage = `Usage:
  node thorium-profile.cjs pack [--legacy] [--self-url <url>] --input <directory> --output <file.thorium> --private-key <private.pem> --public-key <public.pem>
  node thorium-profile.cjs verify --input <file.thorium> --public-key <public.pem> [--legacy-input <legacy.thorium>] [--print-timestamp]

Use pack --legacy only for Thorium v3.5.1 (CRC32). Verify requires a current primary archive.
Requires Node.js 24 or newer. Keys must use EC P-521 (secp521r1).
--legacy-input additionally verifies the matching legacy companion of a current archive.
--print-timestamp prints only the verified manifest's modified or created timestamp.
Output files are never overwritten. The output directory must already exist.`;

async function main() {
    const { values, positionals } = parseArgs({
        options: {
            input: { type: "string" },
            "legacy-input": { type: "string" },
            output: { type: "string" },
            "private-key": { type: "string" },
            "public-key": { type: "string" },
            "self-url": { type: "string" },
            "print-timestamp": { type: "boolean" },
            legacy: { type: "boolean" },
            help: { type: "boolean", short: "h" },
        },
        allowPositionals: true,
        strict: true,
    });
    if (values.help) {
        console.log(usage);
        return;
    }
    const [command] = positionals;
    if (positionals.length !== 1 || !values.input || !values["public-key"]) {
        throw new Error(usage);
    }
    if (command === "pack") {
        if (!values.output || !values["private-key"] || values["print-timestamp"] || values["legacy-input"] !== undefined) {
            throw new Error(usage);
        }
        const output = await packProfile(
            values.input, values.output, values["private-key"], values["public-key"], values.legacy, values["self-url"],
        );
        console.log(`OUTPUT= ${output}`);
    } else if (command === "verify") {
        if (values.legacy || values.output || values["private-key"] || values["legacy-input"] === "" || values["self-url"] !== undefined) {
            throw new Error(usage);
        }
        const manifest = await verifyProfile(values.input, await readPublicKey(values["public-key"]), values["legacy-input"]);
        console.log(values["print-timestamp"] ? manifest.modified ?? manifest.created : `VERIFIED= ${values.input}`);
    } else {
        throw new Error(usage);
    }
}

main().catch((error: unknown) => {
    console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
});
