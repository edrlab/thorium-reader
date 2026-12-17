import { expect, test } from "@jest/globals";
import { createHash } from "node:crypto";
import * as path from "node:path";
import { buffer } from "node:stream/consumers";
import { readiumCssTransformHtml } from "@r2-navigator-js/electron/common/readium-css-inject";
import { PublicationParsePromise } from "@r2-shared-js/parser/publication-parser";
import { Transformers } from "@r2-shared-js/transform/transformer";
import { TransformerHTML } from "@r2-shared-js/transform/transformer-html";
import type { IZip } from "@r2-utils-js/_utils/zip/zip";
import { publicationAssetResponse } from "readium-desktop/main/streamer/publicationAssetResponse";
import { toSha256Hex } from "readium-desktop/utils/lcp";

test("LCP Basic ranges match the decrypted chapter and stylesheet of The Waste Land", async () => {
    const file = path.join(__dirname, "fixtures", "wasteland-otf-obf_LCP_dan.lcpl.epub");
    const publication = await PublicationParsePromise(file);
    try {
        expect(publication.LCP.Encryption.Profile).toBe("http://readium.org/lcp/basic-profile");
        await publication.LCP.tryUserKeys([toSha256Hex("dan")]);
        expect(publication.LCP.isReady()).toBe(true);

        const zip = publication.findFromInternal("zip").Value as IZip;
        const links = [...publication.Spine, ...publication.Resources];
        // Check the plaintext against EDRLab's unencrypted edition (see fixtures/README.md).
        for (const [href, hash] of [
            ["EPUB/wasteland-content.xhtml", "048a7ccf20666198ca4953f34e46db2a5dc07ce5048137e01ee0b90ae41c376b"],
            ["EPUB/wasteland.css", "d2dece2e199f47ec83e6d9bf8bf9836f78af550b9bf2602f897d1b08d3d04240"],
        ]) {
            const link = links.find((item) => item.Href === href);
            expect(link.Properties.Encrypted.Compression).toBe("deflate");
            const request = async (range?: string, method = "GET") => publicationAssetResponse(
                publication, link, await zip.entryStreamPromise(href), {
                    url: "thoriumhttps://0.0.0.0/pub/book/" + href, method, headers: range ? { range } : {},
                }, {},
            );
            let bytes = await buffer((await request()).data as NodeJS.ReadableStream);
            expect(createHash("sha256").update(bytes).digest("hex")).toBe(hash);
            expect(bytes.length).toBe(link.Properties.Encrypted.OriginalLength);

            if (link.TypeLink === "application/xhtml+xml") {
                Transformers.instance().add(new TransformerHTML((_pub, chapter, _url, text) =>
                    readiumCssTransformHtml(text, undefined, chapter.TypeLink)));
                bytes = await buffer((await request()).data as NodeJS.ReadableStream);
                expect(bytes.includes("data-readiumcss-injected")).toBe(true);
                expect(bytes.length).toBeGreaterThan(link.Properties.Encrypted.OriginalLength);
            }
            const size = bytes.length;
            for (const [range, begin, end] of [
                ["bytes=0-0", 0, 0],
                ["bytes=-100", size - 100, size - 1],
                [`bytes=${size - 123}-`, size - 123, size - 1],
                [`bytes=${size - 3}-${size + 50}`, size - 3, size - 1],
            ] as const) {
                const response = await request(range);
                expect(response).toMatchObject({
                    statusCode: 206,
                    headers: {
                        "Content-Length": String(end - begin + 1),
                        "Content-Range": `bytes ${begin}-${end}/${size}`,
                    },
                });
                expect(await buffer(response.data as NodeJS.ReadableStream)).toEqual(bytes.subarray(begin, end + 1));
            }
            const head = await request("bytes=0-0", "HEAD");
            expect(head).toMatchObject({ statusCode: 200, headers: { "Content-Length": String(size) } });
            expect(head.data).toBeUndefined();
            expect(head.headers).not.toHaveProperty("Content-Range");
            await expect(request(`bytes=${size}-`)).resolves.toMatchObject({
                statusCode: 416, headers: { "Content-Range": `bytes */${size}` },
            });
        }
    } finally {
        publication.freeDestroy();
    }
});
