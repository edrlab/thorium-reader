import { AwsClient } from "aws4fetch";
import config from "./wrangler.json" with { type: "json" };

// The publisher runs outside the Worker. Only it needs R2 S3 credentials.
export function remoteBucket({ CLOUDFLARE_ACCOUNT_ID: account, R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey }) {
    if (!/^[a-f0-9]{32}$/i.test(account) || !accessKeyId || !secretAccessKey) {
        throw new Error("Set CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY for remote publication");
    }
    const bucket = config.r2_buckets.find(({ binding }) => binding === "PROFILES").bucket_name;
    const base = `https://${account}.r2.cloudflarestorage.com/${bucket}/`;
    const client = new AwsClient({ service: "s3", region: "auto", accessKeyId, secretAccessKey, retries: 3 });

    return {
        async get(key) {
            const response = await client.fetch(base + key, { redirect: "error" });
            if (!response.ok) {
                await response.body?.cancel();
                if (response.status === 404) return null;
                throw new Error(`Reading ${key} failed (HTTP ${response.status})`);
            }
            return { body: response.body, httpEtag: response.headers.get("etag"), json: () => response.json() };
        },
        async put(key, body, { onlyIf, sha256, httpMetadata }) {
            const headers = new Headers(onlyIf);
            headers.set("Content-Type", httpMetadata.contentType);
            if (sha256) headers.set("x-amz-checksum-sha256", Buffer.from(sha256, "hex").toString("base64"));
            const response = await client.fetch(base + key, { method: "PUT", headers, body, redirect: "error" });
            await response.body?.cancel();
            if (response.status === 412) return null;
            if (!response.ok) throw new Error(`Uploading ${key} failed (HTTP ${response.status})`);
            return true;
        },
    };
}
