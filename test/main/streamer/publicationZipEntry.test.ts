import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import { TaJsonDeserialize } from "@r2-lcp-js/serializable";
import { Publication } from "@r2-shared-js/models/publication";
import { IZip } from "@r2-utils-js/_utils/zip/zip";
import { URL_HOST_COMMON, URL_PATH_PREFIX_PUB, URL_PROTOCOL_THORIUMHTTPS } from "readium-desktop/common/streamerProtocol";
import { findDeclaredLink } from "readium-desktop/main/streamer/publicationZipEntry";
import { initSessions, streamerUncachePublication } from "readium-desktop/main/streamer/streamerNoHttp";
import { ZipFile } from "yazl";

type THandler = (req: Request) => Promise<Response>;
const mockHandlers = new Map<string, THandler>();

jest.mock("electron", () => {
    const session = {
        protocol: { handle: (scheme: string, handler: THandler) => mockHandlers.set(scheme, handler) },
        setPermissionCheckHandler: jest.fn(),
        setPermissionRequestHandler: jest.fn(),
        webRequest: { onHeadersReceived: jest.fn(), onBeforeSendHeaders: jest.fn() },
    };
    return {
        app: { getPath: () => "", on: (event: string, listener: () => void) => event === "ready" && listener() },
        protocol: { handle: jest.fn(), registerSchemesAsPrivileged: jest.fn() },
        session: { defaultSession: session, fromPartition: () => session },
    };
});
jest.mock("../../../src/main/di", () => ({ diMainGet: jest.fn() }));
jest.mock("../../../src/main/redux/sagas/note", () => ({ getNotesFromMainWinState: jest.fn() }));

const NFC = "caf\u00e9.css";
const NFD = "cafe\u0301.css";
const MIXED = "r\u00e9sume\u0301.css"; // neither NFC nor NFD

let book: string;

beforeAll(() => initSessions());

beforeEach(() => {
    book = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "thorium-zip-entry-")), "book.epub");
});

afterEach(() => {
    streamerUncachePublication(book);
    fs.rmSync(path.dirname(book), { recursive: true, force: true });
});

const cssFor = (entry: string) => `p { content: "${encodeURIComponent(entry)}"; }`;

async function writeBook(entries: string[], hrefs: string[]) {
    const zip = new ZipFile();
    const add = (name: string, text: string) => zip.addBuffer(Buffer.from(text), name);
    add("mimetype", "application/epub+zip");
    add("META-INF/container.xml", `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`);
    add("OPS/book.opf", `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:test</dc:identifier><dc:title>Test</dc:title></metadata>
        <manifest><item id="page" href="page.xhtml" media-type="application/xhtml+xml"/>
        ${hrefs.map((href, i) => `<item id="css${i}" href="${encodeURIComponent(href)}" media-type="text/css"/>`).join("")}</manifest>
        <spine><itemref idref="page"/></spine></package>`);
    add("OPS/page.xhtml", "<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>Test</title></head><body/></html>");
    entries.forEach((entry) => add("OPS/" + entry, cssFor(entry)));
    zip.end();
    await pipeline(zip.outputStream, fs.createWriteStream(book));
}

async function request(name: string) {
    const id = encodeURIComponent(Buffer.from(book).toString("base64"));
    const url = `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_PUB}/${id}/OPS/${encodeURIComponent(name)}`;
    const response = await mockHandlers.get(URL_PROTOCOL_THORIUMHTTPS)({
        headers: new Headers(), method: "GET", referrer: "", signal: new AbortController().signal, url,
    } as Request);
    return { status: response.status, body: await response.text() };
}

describe("publication resources with composed and decomposed names", () => {
    it.each([
        { label: "NFC only", entries: [NFC], hrefs: [NFC], requested: NFC, served: NFC },
        { label: "NFD only", entries: [NFD], hrefs: [NFD], requested: NFD, served: NFD },
        { label: "both, NFC requested", entries: [NFD, NFC], hrefs: [NFD, NFC], requested: NFC, served: NFC },
        { label: "both, NFD requested", entries: [NFC, NFD], hrefs: [NFC, NFD], requested: NFD, served: NFD },
        { label: "NFD request for an NFC entry", entries: [NFC], hrefs: [NFC], requested: NFD, served: NFC },
        { label: "NFC request for an NFD entry", entries: [NFD], hrefs: [NFD], requested: NFC, served: NFD },
        { label: "NFC entry declared as NFD", entries: [NFC], hrefs: [NFD], requested: NFD, served: NFC },
        { label: "NFD entry declared as NFC", entries: [NFD], hrefs: [NFC], requested: NFD, served: NFD },
        { label: "NFD entry declared and requested as NFC", entries: [NFD], hrefs: [NFC], requested: NFC, served: NFD },
        { label: "NFC entry declared in mixed spelling", entries: [MIXED.normalize("NFC")], hrefs: [MIXED], requested: MIXED, served: MIXED.normalize("NFC") },
        { label: "NFD entry declared in mixed spelling", entries: [MIXED.normalize("NFD")], hrefs: [MIXED], requested: MIXED, served: MIXED.normalize("NFD") },
    ])("serves $label", async ({ entries, hrefs, requested, served }) => {
        await writeBook(entries, hrefs);
        expect(await request(requested)).toEqual({ status: 200, body: cssFor(served) });
    });

    it.each([NFC, NFD])("reports a declared name that is not in the ZIP (%#)", async (requested) => {
        await writeBook([], [NFC, NFD]);
        const { status, body } = await request(requested);
        expect(status).toBe(500);
        expect(body).toContain("Asset not in zip!");
    });

    it.each([[NFC, NFD], [NFD, NFC]])("does not take the other entry's declaration for its own (%#)", async (declared, requested) => {
        await writeBook([NFC, NFD], [declared]);
        const { status, body } = await request(requested);
        expect(status).toBe(500);
        expect(body).toContain("Asset not declared");
    });

    it.each([[NFC, NFD], [NFD, NFC]])("refuses an undeclared entry found by its other spelling (%#)", async (entry, requested) => {
        await writeBook([entry], []);
        const { status, body } = await request(requested);
        expect(status).toBe(500);
        expect(body).toContain("Asset not declared");
    });

    it("prefers an exact nested link over an earlier one in the other spelling", () => {
        const publication = TaJsonDeserialize({
            metadata: { title: "Test" },
            resources: [{ href: NFC }],
            readingOrder: [{ href: "page.xhtml", alternate: [{ href: "x", children: [{ href: NFD }] }] }],
        }, Publication);
        const zip = { hasEntry: (name: string) => name === NFD } as Partial<IZip> as IZip;
        expect(findDeclaredLink(publication, zip, NFD)?.Href).toBe(NFD);
    });
});
