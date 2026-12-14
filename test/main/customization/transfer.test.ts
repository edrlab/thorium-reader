import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { ProfileTimeoutError, transferProfile } from "readium-desktop/main/customization/transfer";
import { httpGet } from "readium-desktop/main/network/http";

jest.mock("readium-desktop/main/network/http", () => ({ httpGet: jest.fn() }));

const get = jest.mocked(httpGet);
const url = "https://example.org/profile.thorium";
const success = { url, statusCode: 200, isSuccess: true, isFailure: false };
const failure = { url, isSuccess: false, isFailure: true };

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

    afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

    it("publishes the local file only once all chunks have been written", async () => {
        const source = path.join(directory, "profile with spaces.thorium");
        const bytes = Buffer.alloc(512 * 1024 + 17, "profile");
        fs.writeFileSync(source, bytes);
        const onProgress = jest.fn(() => fs.existsSync(destination));
        const size = await transferProfile(source, destination, { signal: controller.signal, onProgress });
        expect(size).toBe(bytes.length);
        expect(onProgress.mock.calls.length).toBeGreaterThan(1);
        expect(onProgress.mock.results.every(({ value }) => !value)).toBe(true);
        expect(fs.readFileSync(destination).equals(bytes)).toBe(true);
        expect(fs.readdirSync(directory).sort()).toEqual(["installed.thorium", "profile with spaces.thorium"]);
        expect(get).not.toHaveBeenCalled();
    });

    it("reports download progress and leaves no file for an unchanged conditional request", async () => {
        const options = { signal: controller.signal, onProgress: jest.fn() };
        get.mockResolvedValueOnce({ ...failure, statusCode: 304 });
        await expect(transferProfile(url, destination, options, "v1")).resolves.toBeUndefined();
        expect(get).toHaveBeenCalledWith(url, {
            headers: { "If-None-Match": "v1" }, signal: controller.signal, omitSession: true,
        });
        expect(fs.readdirSync(directory)).toEqual([]);
        expect(options.onProgress).not.toHaveBeenCalled();

        get.mockResolvedValueOnce({ ...success, body: Readable.from([Buffer.from("updated "), Buffer.from("profile")]) });
        const size = await transferProfile(url, destination, options, "v1");
        expect(options.onProgress).toHaveBeenCalled();
        expect(size).toBe(Buffer.byteLength("updated profile"));
        expect(fs.readFileSync(destination, "utf8")).toBe("updated profile");
        await expect(transferProfile(destination, destination, options, "v2")).rejects.toThrow("HTTP(S)");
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
        expect(get).toHaveBeenCalledWith(url, { signal: controller.signal });
        expect(partial.destroyed).toBe(true);
        get.mockResolvedValueOnce({ ...failure, isTimeout: true });
        await expect(transferProfile(url, destination, options)).rejects.toBeInstanceOf(ProfileTimeoutError);
        get.mockResolvedValueOnce({ ...success, body: Readable.from([]) });
        await expect(transferProfile(url, destination, options)).rejects.toThrow("Empty profile");
        expect(options.onProgress).not.toHaveBeenCalled();
        expect(fs.readdirSync(directory)).toEqual([]);
    });
});
