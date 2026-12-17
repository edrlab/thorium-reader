import { describe, expect, it, jest } from "@jest/globals";
import { once } from "node:events";
import * as fs from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { Readable } from "node:stream";
import { getProfileHttp } from "./profileHttp";
import {
    archive, deleteProfile, fileProvisionning, fixture, folder, get, id, installed, newer, original, originalPath,
    readProfileAsset, replacement, setupProfiles, start, success, updateProfile, url,
} from "./profileTestUtils";
import { customizationActions } from "readium-desktop/common/redux/actions";
import type { THttpResponse } from "readium-desktop/common/utils/http";

const query = "?thoriumdesktop=3.6.0-beta.1";

function download(bytes: Buffer, etag: string, source = url) {
    return {
        ...success, url: source, responseUrl: source + query, body: Readable.from([bytes]),
        response: { headers: new Headers({ ETag: etag }) as unknown as THttpResponse["headers"] },
    };
}

function expectUnconditionalSecondCheck(source = url) {
    expect(get).toHaveBeenCalledTimes(2);
    const [target, options] = get.mock.calls[1];
    expect(target).toBe(source + query);
    expect(options.omitSession).toBe(true);
    const headers = new Headers(options.headers as HeadersInit);
    expect(headers.has("If-None-Match")).toBe(false);
    expect(headers.has("If-Modified-Since")).toBe(false);
}

async function installUpdate(switchAway = false) {
    const store = await start();
    get.mockImplementationOnce(async () => {
        if (switchAway) store.dispatch(customizationActions.activating.build(""));
        return download(await archive(newer), "\"installed\"");
    });
    await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("updated");
    expect(store.getState().customization).toMatchObject({
        activate: { id: switchAway ? "" : id }, provision: [{ id, fileName: original, version: Date.parse(newer) }],
    });
    expect(fs.readdirSync(folder)).toEqual([original]);
    return store;
}

describe("signed profile self-updates", () => {
    setupProfiles();

    it("revalidates identical and updated signed archives against a local publisher without repeating activation", async () => {
        const requests: IncomingHttpHeaders[] = [];
        const firstTag = "W/\"publisher-opaque-tag\"";
        const lastModified = "Tue, 10 Mar 2026 14:31:00 GMT";
        let etag = firstTag;
        let bytes: Buffer;
        const server = createServer(({ headers }, response) => {
            requests.push(headers);
            const unchanged = etag ? headers["if-none-match"] === etag : headers["if-modified-since"] === lastModified;
            if (etag) response.setHeader("ETag", etag);
            response.setHeader("Last-Modified", lastModified);
            response.setHeader("Set-Cookie", "publisher=session");
            response.writeHead(unchanged ? 304 : 200).end(unchanged ? undefined : bytes);
        });
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
        try {
            const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/profile.thorium`;
            get.mockImplementation(getProfileHttp());
            const initial = await archive(installed, undefined, endpoint);
            fs.writeFileSync(originalPath, initial);
            const store = await start();
            const before = store.getState().customization;
            // A re-signed copy can be byte-different but have the same verified revision.
            bytes = await archive(installed, undefined, endpoint);
            await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("unchanged");
            await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("unchanged");
            expect(store.getState().customization.provision).toBe(before.provision);
            expect(fs.readFileSync(originalPath)).toEqual(initial);
            expect(JSON.stringify(store.getState())).not.toContain("publisher-opaque-tag");

            bytes = await archive(newer, undefined, endpoint);
            etag = undefined;
            await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("updated");
            const current = store.getState().customization;
            expect(current.activate).toBe(before.activate);
            expect(current.updates).toMatchObject([{
                id, revision: current.provision[0].revision, status: "completed", outcome: "updated", lastChecked: expect.any(Number),
            }]);
            expect(fs.readFileSync(originalPath)).toEqual(bytes);
            await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("unchanged");
            expect(store.getState().customization.provision).toBe(current.provision);
            expect(requests.map((headers) => [headers["if-none-match"], headers["if-modified-since"]])).toEqual([
                [undefined, undefined], [firstTag, undefined], [firstTag, undefined], [undefined, lastModified],
            ]);
            for (const headers of requests) {
                expect(headers.authorization).toBeUndefined();
                expect(headers.cookie).toBeUndefined();
            }
            expect(fs.readdirSync(folder)).toEqual([original]);
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }
    });

    it.each([false, true])("installs without watcher events and survives restart (switch during transfer: %s)", async (switchAway) => {
        const store = await installUpdate(switchAway);
        const { provision } = store.getState().customization;
        await expect(readProfileAsset(provision[0], "logo.svg")).resolves.toEqual(Buffer.from(newer));

        const restarted = await start();
        const [profile] = restarted.getState().customization.provision;
        expect(profile).toEqual(provision[0]);
        expect(fs.readdirSync(folder)).toEqual([profile.fileName]);
        await expect(readProfileAsset(profile, "logo.svg")).resolves.toEqual(Buffer.from(newer));
    });

    it("deletes an update without watcher events and forgets its validators even on identical reinstall", async () => {
        const store = await installUpdate();
        const [selected] = store.getState().customization.provision;
        const bytes = fs.readFileSync(originalPath);
        await store.run(deleteProfile, customizationActions.deleteProfile.build(selected)).toPromise();
        const empty = { activate: { id: "" }, provision: [], updates: [] } as const;
        expect(store.getState().customization).toMatchObject(empty);
        expect(fs.readdirSync(folder)).toEqual([]);
        const restarted = await start();
        expect(restarted.getState().customization).toMatchObject(empty);

        fs.writeFileSync(originalPath, bytes);
        await store.run(fileProvisionning, original, "add").toPromise();
        get.mockResolvedValueOnce(download(bytes, "\"reinstalled\""));
        await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("unchanged");
        expectUnconditionalSecondCheck();
        expect(store.getState().customization.activate.id).toBe("");
    });

    it.each([true, false])("verifies a replacement before the first watcher add (valid: %s)", async (valid) => {
        const store = await installUpdate();
        fs.writeFileSync(originalPath, await archive(replacement, valid ? undefined : "bad signature"));
        await store.run(fileProvisionning, original, "add").toPromise();
        const { activate, provision } = store.getState().customization;
        if (valid) {
            expect(activate.id).toBe(id);
            expect(provision).toMatchObject([{ version: Date.parse(replacement) }]);
            await expect(readProfileAsset(provision[0], "logo.svg")).resolves.toEqual(Buffer.from(replacement));
        } else {
            expect(activate.id).toBe("");
            expect(provision).toEqual([]);
        }
    });

    it("keeps the existing Redux state for an unchanged watcher add after promotion", async () => {
        const store = await installUpdate();
        const before = store.getState().customization;
        await store.run(fileProvisionning, original, "add").toPromise();
        expect(store.getState().customization).toBe(before);
    });

    it("does not give a new self URL the old endpoint's validator", async () => {
        const store = await start();
        const moved = "https://example.org/other.thorium";
        const bytes = await archive(newer, undefined, moved);
        get.mockResolvedValueOnce(download(bytes, "\"old-location\""));
        await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("updated");
        get.mockResolvedValueOnce(download(bytes, "\"new-location\"", moved));
        await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("unchanged");
        expectUnconditionalSecondCheck(moved);
    });

    it.each([200, 304])("detects an on-disk replacement before the watcher reports it during a %i response", async (statusCode) => {
        const store = await start();
        const local = await archive(replacement);
        const incoming = path.join(folder, "local.part");
        get.mockResolvedValueOnce(download(fs.readFileSync(originalPath), "\"prior\""));
        await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("unchanged");
        get.mockImplementationOnce(async () => {
            fs.writeFileSync(incoming, local);
            fs.renameSync(incoming, originalPath);
            if (statusCode === 304) return { url, statusCode, isSuccess: false, isFailure: true };
            return download(await archive(newer), "\"superseded\"");
        });
        await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("superseded");
        expect(new Headers(get.mock.calls[1][1].headers as HeadersInit).get("If-None-Match")).toBe("\"prior\"");
        expect(fs.readFileSync(originalPath)).toEqual(local);
        expect(fs.readdirSync(folder)).toEqual([original]);
        await store.run(fileProvisionning, original, "change").toPromise();
        const [profile] = store.getState().customization.provision;
        expect(profile.version).toBe(Date.parse(replacement));
        await expect(readProfileAsset(profile, "logo.svg")).resolves.toEqual(Buffer.from(replacement));
        expect(store.getState().customization.updates).toEqual([]);
        get.mockResolvedValueOnce(download(local, "\"local\""));
        await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("unchanged");
        const headers = new Headers(get.mock.calls[2][1].headers as HeadersInit);
        expect(headers.has("If-None-Match")).toBe(false);
    });

    it("removes staging and preserves the verified original when promotion fails", async () => {
        const store = await start();
        const before = store.getState().customization;
        const bytes = fs.readFileSync(originalPath);
        const candidate = await archive(newer);
        get.mockResolvedValueOnce(download(candidate, "\"failed-promotion\""));
        const failure = new Error("Cannot replace installed archive");
        const rename = jest.spyOn(jest.requireActual<typeof import("node:fs")>("node:fs"), "renameSync")
            .mockImplementationOnce(() => { throw failure; });
        try {
            await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("unavailable");
        } finally {
            rename.mockRestore();
        }
        expect(store.getState().customization.provision).toBe(before.provision);
        expect(store.getState().customization.updates).toMatchObject([{ id, status: "completed", outcome: "unavailable" }]);
        expect(fs.readdirSync(folder)).toEqual([original]);
        expect(fs.readFileSync(originalPath)).toEqual(bytes);
        await expect(readProfileAsset(before.provision[0], "logo.svg")).resolves.toEqual(Buffer.from(installed));
        get.mockResolvedValueOnce(download(candidate, "\"successful-promotion\""));
        await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("updated");
        expectUnconditionalSecondCheck();
    });

    it.each([
        ["different id", newer, "invalid"],
        ["equal timestamp with different logo bytes", "2026-01-02T13:00:00+01:00", "conflict"],
        ["older timestamp", fixture.created, "older"],
        ["unsigned", newer, "invalid"],
        ["bad signature", newer, "invalid"],
        ["modified resource", newer, "invalid"],
        ["missing logo href", newer, "invalid"],
        ["missing logo file", newer, "invalid"],
        ["missing alternate logo", newer, "invalid"],
        ["unsolicited 304", undefined, "unavailable"],
    ] as const)("keeps the original and discards the download for %s", async (reason, modified, outcome) => {
        const store = await start();
        const before = store.getState().customization;
        const bytes = fs.readFileSync(originalPath);
        if (reason === "unsolicited 304") {
            get.mockResolvedValueOnce({ url, statusCode: 304, isSuccess: false, isFailure: true });
        } else {
            const defect = reason === "equal timestamp with different logo bytes" || reason === "older timestamp" ? undefined : reason;
            get.mockResolvedValueOnce(download(await archive(modified, defect), "\"rejected\""));
        }
        await expect(store.run(updateProfile, id).toPromise()).resolves.toBe(outcome);
        expect(get).toHaveBeenCalledWith(url + query, expect.objectContaining({ omitSession: true }));
        const current = store.getState().customization;
        expect(current.provision).toBe(before.provision);
        expect(current.activate).toBe(before.activate);
        expect(current.lock).toBe(before.lock);
        expect(current.updates).toMatchObject([{ id, revision: before.provision[0].revision, status: "completed", outcome }]);
        expect(fs.readdirSync(folder)).toEqual([original]);
        expect(fs.readFileSync(originalPath)).toEqual(bytes);
        await expect(readProfileAsset(before.provision[0], "logo.svg")).resolves.toEqual(Buffer.from(installed));
        get.mockResolvedValueOnce(download(bytes, "\"restored\""));
        await expect(store.run(updateProfile, id).toPromise()).resolves.toBe("unchanged");
        expectUnconditionalSecondCheck();
    });

    it("isolates a malformed signed logo during startup without losing the valid profile", async () => {
        fs.writeFileSync(path.join(folder, "malformed.thorium"), await archive(newer, "missing logo href"));
        const store = await start();
        expect(store.getState().customization).toMatchObject({
            activate: { id }, provision: [{ id, fileName: original, version: Date.parse(installed) }],
        });
    });
});
