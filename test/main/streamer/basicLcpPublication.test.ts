import { expect, test } from "@jest/globals";
import { createHash } from "node:crypto";
import * as path from "node:path";
import { buffer } from "node:stream/consumers";
import { readiumCssTransformHtml } from "@r2-navigator-js/electron/common/readium-css-inject";
import { PublicationParsePromise } from "@r2-shared-js/parser/publication-parser";
import { Transformers } from "@r2-shared-js/transform/transformer";
import { TransformerHTML } from "@r2-shared-js/transform/transformer-html";
import type { IZip } from "@r2-utils-js/_utils/zip/zip";
import { transformPublicationStream } from "readium-desktop/main/streamer/transformPublicationStream";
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
            const request = async (range?: string) => transformPublicationStream(
                publication, link, "thoriumhttps://0.0.0.0/pub/book/" + href,
                await zip.entryStreamPromise(href), range, undefined,
            );
            let full = await request();
            let bytes = await buffer(full.data);
            expect(createHash("sha256").update(bytes).digest("hex")).toBe(hash);
            expect(bytes.length).toBe(link.Properties.Encrypted.OriginalLength);

            if (href.endsWith(".xhtml")) {
                Transformers.instance().add(new TransformerHTML((_pub, chapter, _url, text) =>
                    readiumCssTransformHtml(text, undefined, chapter.TypeLink)));
                full = await request();
                bytes = await buffer(full.data);
                expect(bytes.includes("data-readiumcss-injected")).toBe(true);
                expect(bytes.length).toBeGreaterThan(link.Properties.Encrypted.OriginalLength);
            }
            const size = bytes.length;
            expect(full).toMatchObject({ statusCode: 200, length: size });
            expect(full.contentRange).toBeUndefined();
            for (const [range, begin, end] of [
                ["bytes=0-0", 0, 0],
                ["bytes=-100", size - 100, size - 1],
                [`bytes=${size - 123}-`, size - 123, size - 1],
                [`bytes=${size - 3}-${size + 50}`, size - 3, size - 1],
            ] as const) {
                const response = await request(range);
                expect(response).toMatchObject({
                    statusCode: 206,
                    length: end - begin + 1,
                    contentRange: `bytes ${begin}-${end}/${size}`,
                });
                expect(await buffer(response.data)).toEqual(bytes.subarray(begin, end + 1));
            }
            await expect(request(`bytes=${size}-`)).resolves.toEqual({
                statusCode: 416, length: 0, contentRange: `bytes */${size}`,
            });
        }
    } finally {
        publication.freeDestroy();
    }
});
