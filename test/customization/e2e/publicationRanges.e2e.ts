import { expect } from "@playwright/test";
import { convertHttpUrlToCustomScheme, R2_SESSION_WEBVIEW } from "@r2-navigator-js/electron/common/sessions";
import * as path from "node:path";
import { test } from "./fixtures";

const book = path.resolve(__dirname, "../profile/thorium_university_press/publications/moby.epub");
const direct = "thoriumhttps://0.0.0.0/pub/" + encodeURIComponent(Buffer.from(book).toString("base64")) + "/";
const css = "OPS/css/feedbooks.css";
const chapter = "OPS/main1.xml";

for (const { base, partition } of [
    { base: direct, partition: undefined },
    { base: convertHttpUrlToCustomScheme(direct), partition: R2_SESSION_WEBVIEW },
]) {
    test(`Publication ranges over ${new URL(base).protocol} match the bytes of a complete GET`, async ({ profile }) => {
        await profile.launch();
        const request = (entry: string, range?: string, method = "GET") =>
            profile.app.evaluate(async ({ session }, { url, partition, method, range }) => {
                const client = partition ? session.fromPartition(partition) : session.defaultSession;
                const response = await client.fetch(url, {
                    method, cache: "no-store", headers: range ? { Range: "bytes=" + range } : {},
                });
                return {
                    status: response.status,
                    length: response.headers.get("Content-Length"),
                    range: response.headers.get("Content-Range"),
                    body: Buffer.from(await response.arrayBuffer()).toString("base64"),
                };
            }, { url: base + entry, partition, method, range });

        const full = await request(css);
        const bytes = Buffer.from(full.body, "base64");
        expect(bytes.length).toBe(254);
        expect(full).toMatchObject({ status: 200, length: "254", range: null });
        for (const [range, start, end] of [
            ["0-0", 0, 0],
            ["-3", 251, 253],
            ["252-300", 252, 253],
            ["251-", 251, 253],
        ] as const) {
            expect(await request(css, range), `GET bytes=${range}`).toEqual({
                status: 206,
                length: String(end - start + 1),
                range: `bytes ${start}-${end}/254`,
                body: bytes.subarray(start, end + 1).toString("base64"),
            });
        }
        expect(await request(css, "254-")).toMatchObject({ status: 416, range: "bytes */254", body: "" });
        expect(await request(css, "0-0", "HEAD")).toEqual({ ...full, body: "" });
        expect(await request(css, "254-", "HEAD")).toEqual({ ...full, body: "" });

        const transformed = await request(chapter);
        const html = Buffer.from(transformed.body, "base64");
        expect(transformed).toMatchObject({ status: 200, length: String(html.length), range: null });
        expect(html.toString()).toContain("data-readiumcss-injected");
        for (const [range, start] of [["0-99", 0], ["-100", html.length - 100]] as const) {
            const partial = await request(chapter, range);
            expect(partial, `XHTML bytes=${range}`).toEqual(partial.status === 200 ? transformed : {
                status: 206,
                length: "100",
                range: `bytes ${start}-${start + 99}/${html.length}`,
                body: html.subarray(start, start + 100).toString("base64"),
            });
        }
        expect(await request(chapter, "0-99", "HEAD")).toEqual({ ...transformed, body: "" });

        // session.fetch can discard a HEAD body that Chromium exposes to the renderer.
        for (const entry of [css, "OPS/missing.css"]) {
            const head = await profile.page.evaluate(async (url) => {
                const response = await fetch(url, { method: "HEAD", cache: "no-store", headers: { Range: "bytes=0-0" } });
                return { ok: response.ok, bytes: (await response.arrayBuffer()).byteLength };
            }, base + entry);
            expect(head, `HEAD ${entry}`).toEqual({ ok: entry === css, bytes: 0 });
        }
    });
}
