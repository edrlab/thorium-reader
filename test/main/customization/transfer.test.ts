import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { once } from "node:events";
import * as fs from "node:fs";
import { createServer, type IncomingHttpHeaders, type RequestListener } from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough, Readable } from "node:stream";
import type { THttpResponse } from "readium-desktop/common/utils/http";
import { ProfileNetworkError, ProfileTimeoutError, transferProfile } from "readium-desktop/main/customization/transfer";
import { httpGet } from "readium-desktop/main/network/http";
import { getProfileHttp } from "./profileHttp";

jest.mock("readium-desktop/main/network/http", () => ({ httpGet: jest.fn() }));

jest.mock("readium-desktop/preprocessor-directives", () => ({ _APP_VERSION: "3.6.0-beta.1+build.42" }));

const query = "?thoriumdesktop=3.6.0-beta.1%2Bbuild.42";
const get = jest.mocked(httpGet);
const url = "https://example.org/profile.thorium";
const success = { url, statusCode: 200, isSuccess: true, isFailure: false };
const failure = { url, isSuccess: false, isFailure: true };

async function withPublisher(respond: RequestListener, test: (origin: string) => Promise<void>) {
    const server = createServer(respond);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Missing publisher address");
        await test(`http://127.0.0.1:${address.port}`);
    } finally {
        server.close();
        await once(server, "close");
    }
}

describe("profile transfers", () => {
    let directory: string;
    let destination: string;
    let controller: AbortController;

    beforeEach(() => {
        get.mockReset();
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-transfer-"));
        destination = path.join(directory, "installed.thorium");
        controller = new AbortController();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        fs.rmSync(directory, { recursive: true, force: true });
    });

    it("publishes the local file only once all chunks have been written", async () => {
        const source = path.join(directory, "profile with spaces.thorium");
        const bytes = Buffer.alloc(512 * 1024 + 17, "profile");
        fs.writeFileSync(source, bytes);
        const onProgress = jest.fn(() => fs.existsSync(destination));
        const result = await transferProfile(source, destination, { signal: controller.signal, onProgress });
        expect(result).toEqual({ status: "downloaded", size: bytes.length });
        expect(onProgress.mock.calls.length).toBeGreaterThan(1);
        expect(onProgress.mock.results.every(({ value }) => !value)).toBe(true);
        expect(fs.readFileSync(destination).equals(bytes)).toBe(true);
        expect(fs.readdirSync(directory).sort()).toEqual(["installed.thorium", "profile with spaces.thorium"]);
        expect(get).not.toHaveBeenCalled();
    });

    it("retries a locked rename without downloading again and cancels a later locked transfer", async () => {
        const options = { signal: controller.signal, onProgress: jest.fn() };
        const locked = Object.assign(new Error("File busy"), { code: "EBUSY" });
        const rename = jest.spyOn(fs.promises, "rename").mockRejectedValueOnce(locked);
        get.mockResolvedValueOnce({ ...success, body: Readable.from([Buffer.from("first")]) });
        await expect(transferProfile(url + "?edition=fr&thoriumdesktop=old", destination, options)).resolves.toMatchObject({ status: "downloaded" });
        expect(get.mock.calls[0][0]).toBe(url + "?edition=fr&thoriumdesktop=3.6.0-beta.1%2Bbuild.42");
        expect(rename).toHaveBeenCalledTimes(2);
        expect(get).toHaveBeenCalledTimes(1);

        rename.mockImplementationOnce(async () => {
            setImmediate(() => controller.abort());
            throw locked;
        });
        get.mockResolvedValueOnce({ ...success, body: Readable.from([Buffer.from("second")]) });
        await expect(transferProfile(url, destination, options)).rejects.toMatchObject({ name: "AbortError" });
        expect(rename).toHaveBeenCalledTimes(3);
        expect(fs.readFileSync(destination, "utf8")).toBe("first");
        expect(fs.readdirSync(directory)).toEqual(["installed.thorium"]);
    });

    it("rejects insecure imports and redirects before requesting the target or replacing the destination", async () => {
        const options = { signal: controller.signal, onProgress: jest.fn() };
        fs.writeFileSync(destination, "previous");
        for (const source of ["http://example.org/profile.thorium", "https://user:pass@example.org/profile.thorium"]) {
            await expect(transferProfile(source, destination, options)).rejects.toThrow();
        }
        expect(get).not.toHaveBeenCalled();

        for (const location of ["http://example.org/profile.thorium", "//user:pass@mirror.example.org/profile", "file:///profile.thorium"]) {
            const body = Readable.from(["redirect"]);
            get.mockClear().mockResolvedValueOnce({
                ...failure, statusCode: 302, body,
                response: { headers: new Headers({ location }) as unknown as THttpResponse["headers"] },
            });
            await expect(transferProfile(url, destination, options)).rejects.toThrow();
            expect(body.destroyed).toBe(true);
            expect(get).toHaveBeenCalledTimes(1);
        }
        expect(options.onProgress).not.toHaveBeenCalled();
        expect(fs.readFileSync(destination, "utf8")).toBe("previous");
        expect(fs.readdirSync(directory)).toEqual(["installed.thorium"]);
    });

    it("reports download progress and leaves no file for an unchanged conditional request", async () => {
        const options = { signal: controller.signal, onProgress: jest.fn() };
        const validators = { etag: "W/\"publisher-v1\"" };
        get.mockResolvedValueOnce({ ...failure, statusCode: 304 });
        await expect(transferProfile(url, destination, options, validators)).resolves.toEqual({ status: "unchanged", validators });
        expect(get).toHaveBeenCalledWith(url + query, {
            headers: { "If-None-Match": validators.etag }, signal: controller.signal, omitSession: true,
            redirect: "manual", parseProblemDetails: false,
        });
        expect(fs.readdirSync(directory)).toEqual([]);
        expect(options.onProgress).not.toHaveBeenCalled();

        get.mockResolvedValueOnce({ ...success, body: Readable.from([Buffer.from("updated "), Buffer.from("profile")]) });
        const result = await transferProfile(url, destination, options, validators);
        expect(options.onProgress).toHaveBeenCalled();
        expect(result).toEqual({ status: "downloaded", size: Buffer.byteLength("updated profile") });
        expect(fs.readFileSync(destination, "utf8")).toBe("updated profile");
        await expect(transferProfile(destination, destination, options, {})).rejects.toThrow("HTTP(S)");
    });

    it("keeps a publisher's condition on the self URL and removes it across a redirect", async () => {
        get.mockImplementation(getProfileHttp());
        const lastModified = "Sun, 06 Nov 1994 08:49:37 GMT";
        const etag = "W/\"publisher,2\"";
        const seen: IncomingHttpHeaders[] = [];
        await withPublisher((request, response) => {
            seen.push(request.headers);
            if (request.url === "/other") {
                response.writeHead(200, { ETag: "\"other\"" }).end("other");
            } else if (seen.length === 1) {
                response.writeHead(200, { ETag: "invalid", "Last-Modified": lastModified }).end("first");
            } else if (seen.length === 2) {
                response.writeHead(200, { ETag: etag, "Last-Modified": lastModified }).end("second");
            } else {
                response.writeHead(302, { Location: "./other", "Set-Cookie": "profile=test" }).end();
            }
        }, async (origin) => {
            const source = origin + "/self";
            const options = { signal: controller.signal, onProgress: jest.fn() };
            const first = await transferProfile(source, destination, options, {});
            expect(first.validators).toEqual({ lastModified });
            const second = await transferProfile(source, destination, options, first.validators);
            expect(second.validators).toEqual({ etag });
            const third = await transferProfile(source, destination, options, second.validators);
            expect(third.validators).toBeUndefined();
            expect(fs.readFileSync(destination, "utf8")).toBe("other");
            expect(seen.map((headers) => [headers["if-none-match"], headers["if-modified-since"]])).toEqual([
                [undefined, undefined], [undefined, lastModified], [etag, undefined], [undefined, undefined],
            ]);
            for (const headers of seen) {
                expect(headers.authorization).toBeUndefined();
                expect(headers.cookie).toBeUndefined();
            }
        });
    });

    it("follows redirects and rejects permanent errors without waiting for large problem bodies", async () => {
        get.mockImplementation(getProfileHttp());
        const problem = JSON.stringify({ title: "Not available", detail: "x".repeat(280_000) });
        const seen: string[] = [];
        await withPublisher((request, response) => {
            seen.push(request.url);
            if (request.url === "/profile") {
                response.writeHead(200).end("new version");
            } else {
                response.setHeader("Content-Type", "application/problem+json");
                if (request.url === "/self" + query) response.writeHead(302, { Location: "/profile" });
                else response.writeHead(404);
                response.end(problem);
            }
        }, async (origin) => {
            const options = { signal: controller.signal, onProgress: jest.fn() };
            await expect(transferProfile(origin + "/self", destination, options, {})).resolves.toMatchObject({ status: "downloaded" });
            await expect(transferProfile(origin + "/missing", destination, options, {})).rejects.toThrow("Not Found");
            expect(seen).toEqual(["/self" + query, "/profile", "/missing" + query]);
            expect(fs.readFileSync(destination, "utf8")).toBe("new version");
            expect(fs.readdirSync(directory)).toEqual(["installed.thorium"]);
        });
    });

    it("fetches a different language even when the new representation has an earlier modification time", async () => {
        const request = getProfileHttp();
        let locale: "en" | "fr" = "en";
        get.mockImplementation((source, options) => request(source, options, undefined, locale));
        const seen: IncomingHttpHeaders[] = [];
        await withPublisher(({ headers }, response) => {
            seen.push(headers);
            const french = headers["accept-language"].startsWith("fr");
            const modified = french ? "Sun, 06 Nov 1994 08:49:37 GMT" : "Sun, 06 Nov 2022 08:49:37 GMT";
            response.setHeader("Vary", "Accept-Encoding, aCcEpT-LaNgUaGe");
            response.setHeader("Last-Modified", modified);
            if (Date.parse(headers["if-modified-since"]) >= Date.parse(modified)) response.writeHead(304).end();
            else response.writeHead(200).end(french ? "Version française" : "English version");
        }, async (origin) => {
            const source = origin + "/self";
            const options = { signal: controller.signal, onProgress: jest.fn() };
            const first = await transferProfile(source, destination, options, {});
            expect(fs.readFileSync(destination, "utf8")).toBe("English version");
            locale = "fr";
            await transferProfile(source, destination, options, first.validators ?? {});
            expect(seen[1]["if-modified-since"]).toBeUndefined();
            expect(fs.readFileSync(destination, "utf8")).toBe("Version française");
        });
    });

    it("ignores future modification times and wildcard variants, and weakly compares a returned 304 entity tag", async () => {
        get.mockImplementation(getProfileHttp());
        await withPublisher((request, response) => {
            const date = "Sun, 06 Nov 1994 08:49:37 GMT";
            if (request.url === "/future" + query) {
                response.writeHead(200, { Date: date, "Last-Modified": "Mon, 07 Nov 1994 08:49:37 GMT" }).end("first");
            } else if (request.url === "/wildcard" + query) {
                response.writeHead(200, { Vary: "*", ETag: "\"v1\"", "Last-Modified": date }).end("second");
            } else {
                response.writeHead(304, { ETag: request.url === "/mismatch" + query ? "\"V1\"" : "\"v1\"", "Last-Modified": date }).end();
            }
        }, async (origin) => {
            const options = { signal: controller.signal, onProgress: jest.fn() };
            for (const route of ["/future", "/wildcard"]) {
                const result = await transferProfile(origin + route, destination, options, {});
                expect(result.validators).toBeUndefined();
            }
            const validators = { etag: "W/\"v1\"" };
            await expect(transferProfile(origin + "/match", destination, options, validators))
                .resolves.toEqual({ status: "unchanged", validators });
            await expect(transferProfile(origin + "/mismatch", destination, options, validators)).rejects.toThrow("HTTP 304");
            expect(fs.readFileSync(destination, "utf8")).toBe("second");
            expect(fs.readdirSync(directory)).toEqual(["installed.thorium"]);
        });
    });

    it("rejects unsolicited or redirected 304s and ignores malformed validators", async () => {
        const options = { signal: controller.signal, onProgress: jest.fn() };
        get.mockResolvedValueOnce({ ...failure, statusCode: 304 })
            .mockResolvedValueOnce({ ...failure, statusCode: 304, responseUrl: url + "?other" });
        await expect(transferProfile(url, destination, options, { etag: "*", lastModified: "1998" })).rejects.toThrow("HTTP 304");
        expect(get).toHaveBeenCalledWith(url + query, expect.objectContaining({ omitSession: true, headers: {} }));
        await expect(transferProfile(url, destination, options, { etag: "\"ok\"" })).rejects.toThrow("HTTP 304");
        expect(fs.readdirSync(directory)).toEqual([]);
    });

    it("distinguishes transient HTTP and interrupted body failures from permanent responses", async () => {
        const options = { signal: controller.signal, onProgress: jest.fn() };
        for (const response of [{ isNetworkError: true }, { statusCode: 408 }, { statusCode: 429 }, { statusCode: 503 }]) {
            get.mockResolvedValueOnce({ ...failure, ...response });
            await expect(transferProfile(url, destination, options, {})).rejects.toBeInstanceOf(ProfileNetworkError);
        }
        get.mockResolvedValueOnce({ ...failure, statusCode: 404 });
        await expect(transferProfile(url, destination, options, {})).rejects.toThrow("HTTP 404");
        const body = Readable.from((async function* () {
            yield Buffer.from("partial");
            throw new Error("connection reset");
        })());
        get.mockResolvedValueOnce({ ...success, body });
        await expect(transferProfile(url, destination, options, {})).rejects.toBeInstanceOf(ProfileNetworkError);
        expect(fs.readdirSync(directory)).toEqual([]);
    });

    it("cancels a stalled response and discards partial data without replacing the destination", async () => {
        fs.writeFileSync(destination, "previous");
        const body = new PassThrough();
        body.write("partial");
        get.mockResolvedValueOnce({ ...success, body });
        const onProgress = jest.fn(() => controller.abort());
        await expect(transferProfile(url, destination, { signal: controller.signal, onProgress })).rejects.toMatchObject({
            name: "AbortError",
        });
        expect(onProgress).toHaveBeenCalledTimes(1);
        expect(body.destroyed).toBe(true);
        expect(fs.readFileSync(destination, "utf8")).toBe("previous");
        expect(fs.readdirSync(directory)).toEqual(["installed.thorium"]);
    });

    it("rejects unsuccessful or empty downloads without leaving files for the watcher", async () => {
        const options = { signal: controller.signal, onProgress: jest.fn() };
        const partial = Readable.from([Buffer.from("unexpected")]);
        get.mockResolvedValueOnce({ ...success, statusCode: 206, body: partial });
        await expect(transferProfile(url, destination, options)).rejects.toThrow("HTTP 206");
        expect(get).toHaveBeenCalledWith(url + query, expect.objectContaining({ signal: controller.signal, omitSession: true, redirect: "manual" }));
        expect(partial.destroyed).toBe(true);
        get.mockResolvedValueOnce({ ...failure, isTimeout: true });
        await expect(transferProfile(url, destination, options)).rejects.toBeInstanceOf(ProfileTimeoutError);
        get.mockResolvedValueOnce({ ...success, body: Readable.from([]) });
        await expect(transferProfile(url, destination, options)).rejects.toThrow("Empty profile");
        expect(options.onProgress).not.toHaveBeenCalled();
        expect(fs.readdirSync(directory)).toEqual([]);
    });
});
