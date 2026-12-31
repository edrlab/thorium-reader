import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import { convertHttpUrlToCustomScheme, READIUM2_ELECTRON_HTTP_PROTOCOL } from "@r2-navigator-js/electron/common/sessions";
import { URL_HOST_COMMON, URL_PATH_PREFIX_PUB, URL_PATH_PREFIX_READIUMCSS, URL_PROTOCOL_THORIUMHTTPS } from "readium-desktop/common/streamerProtocol";
import { matchesIfNoneMatch } from "readium-desktop/main/streamer/entityTag";
import { initSessions, streamerUncachePublication } from "readium-desktop/main/streamer/streamerNoHttp";
import { ZipFile } from "yazl";

type THandler = (req: Request) => Promise<Response>;
const mockHandlers = new Map<string, THandler>();
let mockFolder: string;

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
jest.mock("../../../src/main/streamer/streamerCommon", () => ({
    ...jest.requireActual<object>("../../../src/main/streamer/streamerCommon"),
    get READIUMCSS_FILE_PATH() {
        return mockFolder;
    },
}));

let book: string;

// The title, the audio file name and the style sheet all carry the edition, so every route changes with it.
async function writeEdition(edition: string) {
    streamerUncachePublication(book);
    fs.writeFileSync(path.join(mockFolder, "ReadiumCSS-before.css"), `/* ${edition} */`);
    const zip = new ZipFile();
    Object.entries({
        "mimetype": "application/epub+zip",
        "META-INF/container.xml": `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
            <rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
        "OPS/book.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
            <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:test</dc:identifier><dc:title>${edition}</dc:title></metadata>
            <manifest><item id="page" href="page.xhtml" media-type="application/xhtml+xml" media-overlay="smil"/>
            <item id="smil" href="page.smil" media-type="application/smil+xml"/></manifest>
            <spine><itemref idref="page"/></spine></package>`,
        "OPS/page.smil": `<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body><par><text src="page.xhtml#p"/>
            <audio src="${edition}.mp3" clipBegin="0s" clipEnd="1s"/></par></body></smil>`,
        "OPS/page.xhtml": "<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>Test</title></head><body><p id=\"p\">Test</p></body></html>",
    }).forEach(([name, text]) => zip.addBuffer(Buffer.from(text), name));
    zip.end();
    await pipeline(zip.outputStream, fs.createWriteStream(book));
}

beforeAll(() => initSessions());

beforeEach(async () => {
    mockFolder = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-conditional-"));
    book = path.join(mockFolder, "book.epub");
    await writeEdition("first");
});

afterEach(() => {
    streamerUncachePublication(book);
    fs.rmSync(mockFolder, { recursive: true, force: true });
});

describe.each([URL_PROTOCOL_THORIUMHTTPS, READIUM2_ELECTRON_HTTP_PROTOCOL])("%s conditional requests", (scheme) => {
    const request = (route: string, ifNoneMatch?: string, method = "GET") => {
        const root = `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/`;
        const url = root + (route.endsWith(".css") ? `${URL_PATH_PREFIX_READIUMCSS}/${route}` :
            `${URL_PATH_PREFIX_PUB}/${encodeURIComponent(Buffer.from(book).toString("base64"))}/${route}`);
        return mockHandlers.get(scheme)(new Request(scheme === URL_PROTOCOL_THORIUMHTTPS ? url : convertHttpUrlToCustomScheme(url), {
            headers: ifNoneMatch === undefined ? {} : { "If-None-Match": ifNoneMatch },
            method,
        }));
    };

    describe.each(["manifest.json", "media-overlay.json?resource=all", "ReadiumCSS-before.css"])("%s", (route) => {
        it("answers 304 without a body only when a validator matches", async () => {
            const first = await request(route);
            const etag = first.headers.get("ETag");
            expect(first.status).toBe(200);
            expect(etag).toMatch(/^"[0-9a-f]{64}"$/);
            const body = await first.text();
            expect(body).toContain("first");

            for (const validator of [etag, `W/${etag}`, `"other", W/"a,b" ,${etag}`, "*"]) {
                for (const method of ["GET", "HEAD"]) {
                    const response = await request(route, validator, method);
                    expect([validator, response.status, response.headers.get("ETag")]).toEqual([validator, 304, etag]);
                    expect(response.headers.has("Content-Length")).toBe(false);
                    expect((await response.arrayBuffer()).byteLength).toBe(0);
                }
            }
            for (const validator of ["\"other\"", "W/\"other\", \"a,b\"", "\"*\"", etag.slice(1, -1), ""]) {
                const response = await request(route, validator);
                expect([validator, response.status, response.headers.get("ETag")]).toEqual([validator, 200, etag]);
                expect(await response.text()).toBe(body);
            }
        });

        it("sends the new representation after the content changes", async () => {
            const etag = (await request(route)).headers.get("ETag");
            await writeEdition("second");

            const response = await request(route, etag);
            expect(response.status).toBe(200);
            expect(response.headers.get("ETag")).not.toBe(etag);
            expect(await response.text()).toContain("second");
        });
    });

    it("keeps the 404 of a missing file for a wildcard", async () => {
        expect((await request("missing.css", "*")).status).toBe(404);
    });
});

it("finds If-None-Match in any letter case", () => {
    for (const name of ["If-None-Match", "if-none-match", "IF-NONE-MATCH"]) {
        expect(matchesIfNoneMatch({ Accept: "*/*", [name]: "\"tag\"" }, "\"tag\"")).toBe(true);
    }
    expect(matchesIfNoneMatch({ "If-Match": "\"tag\"" }, "\"tag\"")).toBe(false);
});
