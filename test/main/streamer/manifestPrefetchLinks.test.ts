import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import { convertHttpUrlToCustomScheme, READIUM2_ELECTRON_HTTP_PROTOCOL } from "@r2-navigator-js/electron/common/sessions";
import { URL_HOST_COMMON, URL_PATH_PREFIX_PUB, URL_PROTOCOL_THORIUMHTTPS } from "readium-desktop/common/streamerProtocol";
import { initSessions, streamerUncachePublication } from "readium-desktop/main/streamer/streamerNoHttp";
import { ZipFile } from "yazl";

type THandler = (req: Request) => Promise<Response>;
const mockHandlers = new Map<string, THandler>();

jest.mock("electron", () => {
    const session = {
        protocol: { handle: (scheme: string, handler: THandler) => mockHandlers.set(scheme, handler) },
        setPermissionCheckHandler: jest.fn(),
        setPermissionRequestHandler: jest.fn(),
        webRequest: { onBeforeSendHeaders: jest.fn(), onHeadersReceived: jest.fn() },
    };
    return {
        app: { getPath: () => "", on: (event: string, listener: () => void) => event === "ready" && listener() },
        protocol: { handle: jest.fn(), registerSchemesAsPrivileged: jest.fn() },
        session: { defaultSession: session, fromPartition: () => session },
    };
});
jest.mock("../../../src/main/di", () => ({ diMainGet: jest.fn() }));
jest.mock("../../../src/main/redux/sagas/note", () => ({ getNotesFromMainWinState: jest.fn() }));

const CSS = "p { color: blue; }";

let folder: string;
let book: string;

beforeAll(() => initSessions());

beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-prefetch-"));
});

afterEach(() => {
    streamerUncachePublication(book);
    fs.rmSync(folder, { recursive: true, force: true });
});

async function writeZip(fileName: string, entries: Record<string, string>) {
    book = path.join(folder, fileName);
    const zip = new ZipFile();
    Object.entries(entries).forEach(([name, text]) => zip.addBuffer(Buffer.from(text), name));
    zip.end();
    await pipeline(zip.outputStream, fs.createWriteStream(book));
}

const writeEpub = (items: Array<[href: string, type: string]>, entries: Record<string, string> = {}) => writeZip("book.epub", {
    "mimetype": "application/epub+zip",
    "META-INF/container.xml": `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OPS/book.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:test</dc:identifier><dc:title>Test</dc:title></metadata>
        <manifest><item id="page" href="page.xhtml" media-type="application/xhtml+xml"/>
        ${items.map(([href, type], i) => `<item id="r${i}" href="${href}" media-type="${type}"/>`).join("")}</manifest>
        <spine><itemref idref="page"/></spine></package>`,
    "OPS/page.xhtml": "<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>Test</title></head><body/></html>",
    ...entries,
});

const manifestUrl = () => convertHttpUrlToCustomScheme(
    `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_PUB}/${encodeURIComponent(Buffer.from(book).toString("base64"))}/manifest.json`);

const request = (url: string, method = "GET") => mockHandlers.get(READIUM2_ELECTRON_HTTP_PROTOCOL)({
    headers: new Headers(), method, referrer: "", signal: new AbortController().signal, url,
} as Request);

// GET and HEAD must both succeed with the same hints.
async function requestManifestLink() {
    const get = await request(manifestUrl());
    const head = await request(manifestUrl(), "HEAD");
    expect([get.status, head.status]).toEqual([200, 200]);
    expect(JSON.parse(await get.text())).toHaveProperty("metadata.title", "Test");
    expect(await head.text()).toBe("");
    expect(head.headers.get("Link")).toBe(get.headers.get("Link"));
    return get.headers.get("Link");
}

describe("manifest prefetch links", () => {
    it.each([
        ["style.css", "text/css"],
        ["css/it's-(a),b;c=d&amp;e+f@g!$~*.css", "text/css"],
        ["表.css", "text/css"],
        ["%E8%A1%A8.css", "text/css"],
        ["%E3%82%B9%E3%82%AF%E3%83%AA%E3%83%97%E3%83%88.js", "text/javascript"],
        ["フォント/明朝 📖.woff2", "font/woff2"],
        ["%C3%A9t%C3%A9.css", "text/css"],
        ["100%25.css", "text/css"],
        ["%25E8%25A1%25A8.css", "text/css"], // the file name itself is "%E8%A1%A8.css"
        ["a%20%231%3F%3C%22%3E%0A.css", "text/css"],
    ])("hints the URL that a page requests for %s", async (reference, type) => {
        const href = reference.replace("&amp;", "&");
        await writeEpub([[reference, type]], { [`OPS/${decodeURIComponent(href)}`]: CSS });

        const url = new URL(`OPS/${href}`, manifestUrl()).href;
        expect(await requestManifestLink()).toBe(`<${url}>;rel=prefetch,`);

        const asset = await request(url);
        expect(asset.status).toBe(200);
        expect(await asset.text()).toBe(CSS);
    });

    it("encodes the hrefs of a JSON manifest once", async () => {
        await writeZip("book.webpub", {
            "manifest.json": JSON.stringify({
                metadata: { title: "Test" },
                readingOrder: [{ href: "page.html", type: "text/html" }],
                resources: ["css/%E8%A1%A8%20100%25.css", "css/表.css"].map((href) => ({ href, type: "text/css" })),
            }),
        });
        const base = new URL("css/", manifestUrl()).href;
        expect(await requestManifestLink()).toBe(
            `<${base}%E8%A1%A8%20100%25.css>;rel=prefetch,<${base}%E8%A1%A8.css>;rel=prefetch,`);
    });

    it("omits a name that has no URL form", async () => {
        await writeEpub([["&#xD800;.css", "text/css"], ["style.css", "text/css"]]);
        expect(await requestManifestLink()).toBe(`<${new URL("OPS/style.css", manifestUrl()).href}>;rel=prefetch,`);
    });

    it("sends no Link header when every hint is omitted", async () => {
        await writeEpub([["&#xD800;.css", "text/css"]]);
        expect(await requestManifestLink()).toBeNull();
    });
});
