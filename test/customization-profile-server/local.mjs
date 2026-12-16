import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import config from "../../projects/customization-profile-server/wrangler.json" with { type: "json" };

const project = new URL("../../projects/customization-profile-server/", import.meta.url);
const { Miniflare } = createRequire(new URL("package.json", project))("miniflare");

export const mf = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    workers: [{
        config: {
            name: config.name,
            compatibilityDate: config.compatibility_date,
            manifest: {
                mainModule: config.main,
                modulesRoot: fileURLToPath(project),
                modules: {
                    [config.main]: { type: "esm", contents: readFileSync(new URL(config.main, project), "utf8") },
                    "release.mjs": { type: "esm", contents: readFileSync(new URL("release.mjs", project), "utf8") },
                },
            },
            env: { [config.r2_buckets[0].binding]: { type: "r2", name: config.r2_buckets[0].bucket_name } },
        },
    }],
});
