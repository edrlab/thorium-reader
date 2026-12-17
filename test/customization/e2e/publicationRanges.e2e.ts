import { type ElectronApplication, expect } from "@playwright/test";
import * as fs from "node:fs";
import * as path from "node:path";
import {
    convertCustomSchemeToHttpUrl, convertHttpUrlToCustomScheme, R2_SESSION_WEBVIEW,
} from "../../../src/r2-xxx-js/r2-navigator-js/electron/common/sessions";
import { test } from "./fixtures";

async function checkPublicationRanges(app: ElectronApplication, base: string,
    entries: { href: string; originalLength?: number }[]) {
    for (const partition of ["", R2_SESSION_WEBVIEW]) {
        const root = partition ? convertHttpUrlToCustomScheme(base) : base;
        const request = (entry: string, range?: string, method = "GET") =>
            app.evaluate(async ({ session }, args) => {
                const s = args.partition ? session.fromPartition(args.partition) : session.defaultSession;
                const response = await s.fetch(args.url, {
                    method: args.method, cache: "no-store",
                    headers: args.range ? { Range: args.range } : {},
                });
                return {
                    status: response.status,
                    length: response.headers.get("content-length"),
                    range: response.headers.get("content-range"),
                    body: Buffer.from(await response.arrayBuffer()).toString("base64"),
                };
            }, { partition, url: root + entry, method, range });

        for (const { href: entry, originalLength } of entries) {
            await test.step(`${new URL(root).protocol} ${entry}`, async () => {
                const full = await request(entry);
                expect(full.status).toBe(200);
                const bytes = Buffer.from(full.body, "base64");
                const size = bytes.length;
                expect(size).toBeGreaterThan(100);
                expect(full.length).toBe(String(size));
                const ranges: [string, number, number][] = [
                    ["0-0", 0, 0],
                    ["0-99", 0, 99],
                    ["-3", size - 3, size - 1],
                    [`${size - 2}-${size + 10}`, size - 2, size - 1],
                    [`${size - 3}-`, size - 3, size - 1],
                ];
                if (entry.endsWith(".css")) {
                    if (originalLength !== undefined) expect(size).toBe(originalLength);
                } else {
                    if (originalLength !== undefined) {
                        expect(size).toBeGreaterThan(originalLength);
                        // Cross a 16 KiB boundary and seek past the encrypted entry's size.
                        ranges.push(["16380-16400", 16380, 16400], ["40000-", 40000, size - 1]);
                    }
                    const marker = Buffer.from("data-readiumcss-injected");
                    const begin = bytes.indexOf(marker);
                    expect(begin, root + entry + " should contain the ReadiumCSS marker").toBeGreaterThanOrEqual(0);
                    const end = begin + marker.length - 1;
                    ranges.push([`${begin}-${end}`, begin, end]);
                }
                for (const [range, begin, end] of ranges) {
                    const { body, ...headers } = await request(entry, "bytes=" + range);
                    expect(headers, root + entry + " " + range).toEqual({
                        status: 206, length: String(end - begin + 1), range: `bytes ${begin}-${end}/${size}`,
                    });
                    expect(Buffer.from(body, "base64").equals(bytes.subarray(begin, end + 1)),
                        root + entry + " " + range + " should match the full GET").toBe(true);
                }
                expect(await request(entry, `bytes=${size}-`)).toMatchObject({
                    status: 416, range: `bytes */${size}`, body: "",
                });
                for (const range of ["bytes=0-0", `bytes=${size}-`]) {
                    expect(await request(entry, range, "HEAD")).toEqual({
                        status: 200, length: String(size), range: null, body: "",
                    });
                }
            });
        }
    }
}

test("Publication ranges match the served CSS and transformed XHTML bytes", async ({ profile }) => {
    await profile.launch();
    const book = path.resolve(__dirname, "../profile/thorium_university_press/publications/moby.epub");
    const base = "thoriumhttps://0.0.0.0/pub/" + encodeURIComponent(Buffer.from(book).toString("base64")) + "/";
    await checkPublicationRanges(profile.app, base, [{ href: "OPS/css/feedbooks.css" }, { href: "OPS/main0.xml" }]);

    // The main process can discard HEAD bodies that the renderer still receives.
    for (const root of [base, convertHttpUrlToCustomScheme(base)]) {
        for (const [entry, status] of [["OPS/css/feedbooks.css", 200], ["OPS/missing.css", 500]] as const) {
            const head = await profile.page.evaluate(async (url) => {
                const response = await fetch(url, { method: "HEAD", headers: { Range: "bytes=0-0" }, cache: "no-store" });
                return { status: response.status, bytes: (await response.arrayBuffer()).byteLength };
            }, root + entry);
            expect(head, `HEAD ${root}${entry}`).toEqual({ status, bytes: 0 });
        }
    }
});

test("Native LCP ranges match the unlocked CSS and XHTML in The Waste Land @lcp", async ({ profile, request }) => {
    const passphrase = process.env.THORIUM_TEST_LCP_PASSPHRASE;
    test.skip(!passphrase, "Set THORIUM_TEST_LCP_PASSPHRASE to the public EDRLab sample passphrase");
    test.setTimeout(120_000);
    expect(fs.existsSync(path.resolve(__dirname, "../../../dist/external-assets/lcp.node")),
        "Build Thorium with the native LCP library").toBe(true);

    const license = await request.get("https://www.edrlab.org/public/feed/the-waste-land/the-waste-land.lcpl");
    await expect(license).toBeOK();
    const file = path.join(profile.data, "the-waste-land.lcpl");
    fs.writeFileSync(file, await license.body());
    await profile.launch(file);
    const input = profile.page.getByLabel("Passphrase", { exact: true });
    await expect(input).toBeVisible({ timeout: 45_000 });
    await input.fill(passphrase);
    await profile.page.getByRole("dialog").getByRole("button", { name: "Open", exact: true }).click();

    const reader = await profile.window("reader");
    const chapter = reader.locator('webview[src^="httpsr2:"]').first();
    await expect(chapter).toHaveAttribute("src", /\/EPUB\/wasteland-content\.xhtml/);
    const base = new URL("../", convertCustomSchemeToHttpUrl(await chapter.getAttribute("src"))).href;
    const entries = await profile.app.evaluate(async ({ session }, url) => {
        const response = await session.defaultSession.fetch(url, { cache: "no-store" });
        if (!response.ok) throw new Error(`Sample manifest returned ${response.status}`);
        const manifest = await response.json();
        return [...manifest.readingOrder, ...manifest.resources]
            .filter((link) => link.properties?.encrypted)
            .map(({ href, properties }) => ({ href, ...properties.encrypted }));
    }, base + "manifest.json");
    expect(entries.map(({ href }) => href).sort()).toEqual([
        "EPUB/wasteland-content.xhtml", "EPUB/wasteland-night.css", "EPUB/wasteland.css",
    ]);
    for (const entry of entries) {
        expect(entry).toMatchObject({
            scheme: "http://readium.org/2014/01/lcp",
            profile: "http://readium.org/lcp/profile-2.1",
            compression: "deflate",
        });
        expect(entry.originalLength).toBeGreaterThan(0);
    }
    await checkPublicationRanges(profile.app, base, entries);
});

test("PDF.js HEAD reports the served size of static and injected assets without a body", async ({ profile }) => {
    await profile.launch();
    for (const asset of ["viewer.css", "viewer.html"]) {
        const { get, head } = await profile.page.evaluate(async (url) => {
            const request = async (method: string) => {
                const response = await fetch(url, { method, cache: "no-store" });
                return {
                    status: response.status,
                    length: response.headers.get("content-length"),
                    bytes: (await response.arrayBuffer()).byteLength,
                };
            };
            return { head: await request("HEAD"), get: await request("GET") };
        }, "thoriumhttps://0.0.0.0/pdfjs/web/" + asset);
        expect(get.status).toBe(200);
        expect(get.bytes).toBeGreaterThan(0);
        expect(head).toEqual({ status: 200, length: String(get.bytes), bytes: 0 });
    }
});
