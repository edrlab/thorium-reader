import { afterEach, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setImmediate } from "node:timers/promises";
import { TaJsonDeserialize } from "@r2-lcp-js/serializable";
import { Publication } from "@r2-shared-js/models/publication";
import { Transformers } from "@r2-shared-js/transform/transformer";
import { IZip } from "@r2-utils-js/_utils/zip/zip";
import { URL_HOST_COMMON, URL_PATH_PREFIX_PUB, URL_PROTOCOL_THORIUMHTTPS } from "readium-desktop/common/streamerProtocol";
import { findDeclaredLink } from "readium-desktop/main/streamer/publicationZipEntry";
import {
    initSessions, streamerIsPublicationCached, streamerLoadOrGetCachedPublication, streamerUncachePublication,
} from "readium-desktop/main/streamer/streamerNoHttp";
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

function openResource(name: string, method = "GET", headers = new Headers(), signal = new AbortController().signal) {
    const id = encodeURIComponent(Buffer.from(book).toString("base64"));
    const url = `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_PUB}/${id}/OPS/${encodeURIComponent(name)}`;
    return mockHandlers.get(URL_PROTOCOL_THORIUMHTTPS)({ headers, method, referrer: "", signal, url } as Request);
}

async function request(name: string) {
    const response = await openResource(name);
    return { status: response.status, body: await response.text() };
}

describe("publication ZIP lifetime during protocol requests", () => {
    let zip: IZip;

    beforeEach(async () => {
        await writeBook([NFC], [NFC]);
        const publication = await streamerLoadOrGetCachedPublication(book);
        zip = publication.findFromInternal("zip").Value as IZip;
    });

    afterEach(() => jest.restoreAllMocks());

    it.skip("TODO #4298: keep a pending EPUB read alive after eviction and a concurrent request failure", async () => {
        const release = jest.spyOn(zip, "freeDestroy");
        const open = zip.entryStreamPromise.bind(zip);
        let resume: () => void;
        const paused = new Promise<void>(resolve => { resume = resolve; });
        const started = new Promise<void>(resolve => {
            jest.spyOn(zip, "entryStreamPromise")
                .mockImplementationOnce(async entry => {
                    resolve();
                    await paused;
                    return open(entry);
                })
                .mockRejectedValueOnce(new Error("Second entry failed"));
        });

        const pending = request(NFC);
        await started;
        expect((await request(NFC)).status).toBe(500);
        streamerUncachePublication(book);
        expect(streamerIsPublicationCached(book)).toBe(false);
        expect(release).not.toHaveBeenCalled();
        resume();
        expect(await pending).toEqual({ status: 200, body: cssFor(NFC) });
        await setImmediate();
        expect(release).toHaveBeenCalledTimes(1);
    });

    it.skip("TODO #4311: close the unused ZIP entry when a transformer rejects before reading", async () => {
        const source = new PassThrough();
        jest.spyOn(zip, "entryStreamPromise").mockResolvedValueOnce({
            length: 64, stream: source, reset: async () => { throw new Error("Unexpected reset"); },
        });
        jest.spyOn(Transformers, "tryStream").mockRejectedValueOnce(new Error("Transform failed"));
        try {
            expect((await request(NFC)).status).toBe(500);
            await setImmediate();
            expect(source.destroyed).toBe(true);
            expect(await request(NFC)).toEqual({ status: 200, body: cssFor(NFC) });
        } finally {
            source.destroy();
        }
    });

    const outcomes = ["complete", "abort", "error"] as const;
    it.skip.each(outcomes)("TODO #4235: clean up a range source while the ZIP stays cached (%s)",
        outcome => checkRange(outcome, false));
    it.skip.each(outcomes)("TODO #4310: retain an evicted ZIP until the response body settles (%s)",
        outcome => checkRange(outcome, true));

    async function checkRange(outcome: typeof outcomes[number], evict: boolean) {
        const release = jest.spyOn(zip, "freeDestroy");
        const source = new PassThrough();
        jest.spyOn(zip, "entryStreamPromise").mockResolvedValueOnce({
            length: 64, stream: source, reset: async () => { throw new Error("Unexpected reset"); },
        });
        const controller = new AbortController();
        const response = await openResource(NFC, "GET", new Headers({ Range: "bytes=2-5" }), controller.signal);
        expect(response.status).toBe(206);
        expect(response.headers.get("Content-Range")).toBe("bytes 2-5/64");
        if (evict) streamerUncachePublication(book);
        expect(streamerIsPublicationCached(book)).toBe(!evict);
        expect(release).not.toHaveBeenCalled();

        if (outcome === "complete") {
            // A range finishes without consuming the whole entry.
            source.write("abcdefgh");
            expect(await response.text()).toBe("cdef");
        } else if (outcome === "abort") {
            controller.abort();
        } else {
            expect(source.listenerCount("error")).toBeGreaterThan(0);
            const body = response.text();
            source.destroy(new Error("Entry read failed"));
            await expect(body).rejects.toThrow("Entry read failed");
        }
        await setImmediate();
        expect(source.destroyed).toBe(true);
        expect(release).toHaveBeenCalledTimes(evict ? 1 : 0);
        if (!evict) expect(await request(NFC)).toEqual({ status: 200, body: cssFor(NFC) });
    }

    it.skip("TODO #4235 #4310: close an unread HEAD stream without releasing a concurrent GET", async () => {
        const release = jest.spyOn(zip, "freeDestroy");
        const get = new PassThrough();
        const head = new PassThrough();
        const reset = async (): Promise<never> => { throw new Error("Unexpected reset"); };
        jest.spyOn(zip, "entryStreamPromise")
            .mockResolvedValueOnce({ length: 4, stream: get, reset })
            .mockResolvedValueOnce({ length: 4, stream: head, reset });
        const response = await openResource(NFC);
        const headResponse = await openResource(NFC, "HEAD");
        expect(headResponse.headers.get("Content-Length")).toBe("4");
        expect(head.destroyed).toBe(true);
        streamerUncachePublication(book);
        expect(release).not.toHaveBeenCalled();
        get.end("body");
        expect(await response.text()).toBe("body");
        await setImmediate();
        expect(release).toHaveBeenCalledTimes(1);
    });
});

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
