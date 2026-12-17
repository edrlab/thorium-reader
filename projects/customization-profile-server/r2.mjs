import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import config from "./wrangler.json" with { type: "json" };

export async function withProfileBucket(remote, publish, getPlatformProxy) {
    let directory;
    let proxy;
    try {
        let configPath = join(import.meta.dirname, "wrangler.json");
        if (remote) {
            // Only the publisher should connect to live R2. Keep wrangler dev local.
            const bucket = config.r2_buckets.find(({ binding }) => binding === "PROFILES");
            if (!bucket?.bucket_name) throw new Error("Missing PROFILES bucket in wrangler.json");
            directory = await mkdtemp(join(tmpdir(), "thorium-r2-"));
            configPath = join(directory, "wrangler.json");
            await writeFile(configPath, JSON.stringify({
                name: config.name,
                account_id: config.account_id,
                compatibility_date: config.compatibility_date,
                r2_buckets: [{ ...bucket, remote: true }],
            }));
        }
        proxy = await getPlatformProxy({
            configPath,
            persist: remote ? false : { path: join(import.meta.dirname, ".wrangler/state/v3") },
            remoteBindings: remote,
        });
        return await publish(proxy.env.PROFILES);
    } finally {
        try {
            await proxy?.dispose();
        } finally {
            if (directory) await rm(directory, { recursive: true, force: true });
        }
    }
}
