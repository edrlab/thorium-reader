import { afterAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { applyMiddleware, combineReducers, createStore } from "redux";
import createSagaMiddleware from "redux-saga";
import { ZipFile } from "yazl";
import type { ICustomizationManifest } from "readium-desktop/common/readium/customization/manifest";
import { profileContentHash, profileSignatureAlgorithm } from "readium-desktop/common/readium/customization/profileArchive";
import { profileContentHashAlgorithm } from "readium-desktop/common/readium/customization/profile.schema";
import { customizationActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageActivatingLockReducer } from "readium-desktop/common/redux/reducers/customization/lock";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import { httpGet } from "readium-desktop/main/network/http";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({}));
jest.mock("nanoid", () => ({ nanoid: randomUUID }));
jest.mock("readium-desktop/main/network/http", () => ({ httpGet: jest.fn() }));
jest.mock("readium-desktop/main/redux/sagas/opdsAuthentication", () => ({}));
jest.mock("readium-desktop/main/tools/error", () => ({}));
jest.mock("readium-desktop/common/services/translator", () => ({}));
jest.mock("../../../src/main/di", () => ({}));
jest.mock("@r2-lcp-js/serializable", () => ({}));
jest.mock("@r2-opds-js/opds/opds2/opds2-publication", () => ({}));

const root = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-profile-updates-"));
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "secp521r1" });
const key = publicKey.export({ type: "spki", format: "pem" });
jest.doMock("readium-desktop/common/constant", () => ({ USER_DATA_FOLDER: root }));
jest.doMock("readium-desktop/preprocessor-directives", () => ({ _CUSTOMIZATION_PROFILE_PUB_KEY: key }));
const { customizationWellKnownFolder: folder, readProfileAsset } =
    jest.requireActual<typeof import("readium-desktop/main/customization/provisioning")>("readium-desktop/main/customization/provisioning");
const { sagaCustomizationProfileProvisioning, updateProfile, deleteProfile, fileProvisionning } =
    jest.requireActual<typeof import("readium-desktop/main/redux/sagas/customization")>("readium-desktop/main/redux/sagas/customization");

const fixture: ICustomizationManifest = JSON.parse(fs.readFileSync("test/customization/profile/troublion/manifest.json", "utf8"));
const id = fixture.identifier;
const url = "https://example.org/profile.thorium";
const installed = "2026-01-02T12:00:00Z";
const newer = "2026-01-03T12:00:00Z";
const replacement = "2026-01-04T12:00:00Z";
const original = "original.thorium";
const originalPath = path.join(folder, original);
const get = jest.mocked(httpGet);
const success = { url, statusCode: 200, isSuccess: true, isFailure: false };

type Defect = "different id" | "unsigned" | "bad signature" | "modified resource" | "missing logo href" | "missing logo file";

function archive(modified: string, defect?: Defect) {
    const logo = Buffer.from(modified);
    const href = defect === "missing logo file" ? "absent.svg" : "logo.svg";
    const manifest = {
        ...fixture, modified,
        identifier: defect === "different id" ? "https://example.org/another" : id,
        links: [{ rel: "self", href: url }],
        images: [{ rel: "logo", href: defect === "missing logo href" ? undefined : href }],
        contentHashAlgorithm: profileContentHashAlgorithm,
        contentHash: profileContentHash(new Map([["logo.svg", {
            size: logo.length, digest: createHash("sha256").update(logo).digest(),
        }]])),
    };
    const signature = defect === "unsigned" ? undefined : {
        algorithm: profileSignatureAlgorithm, key,
        value: sign("sha256", Buffer.from(JSON.stringify(manifest)), privateKey).toString("hex"),
    };
    if (defect === "bad signature") manifest.title = "Altered after signing";
    const zip = new ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify({ ...manifest, signature })), "manifest.json");
    zip.addBuffer(defect === "modified resource" ? Buffer.from("changed") : logo, "logo.svg");
    zip.end();
    return buffer(zip.outputStream);
}

async function start() {
    const middleware = createSagaMiddleware({ onError: () => undefined });
    const store = createStore(combineReducers({
        customization: combineReducers({
            activate: customizationPackageActivatingReducer,
            lock: customizationPackageActivatingLockReducer,
            provision: customizationPackageProvisioningReducer,
        }),
    }), applyMiddleware(middleware));
    store.dispatch(customizationActions.activating.build(id));
    await middleware.run(sagaCustomizationProfileProvisioning).toPromise();
    return { ...store, run: middleware.run };
}

async function installUpdate(switchAway = false) {
    const store = await start();
    get.mockImplementationOnce(async () => {
        if (switchAway) store.dispatch(customizationActions.activating.build(""));
        return { ...success, body: Readable.from([await archive(newer)]) };
    });
    await store.run(updateProfile, id).toPromise();
    expect(store.getState().customization).toMatchObject({
        activate: { id: switchAway ? "" : id }, provision: [{ id, fileName: original, version: Date.parse(newer) }],
    });
    expect(fs.readdirSync(folder)).toEqual([original]);
    return store;
}

describe("signed profile self-updates", () => {
    beforeEach(async () => {
        get.mockReset();
        expect(path.dirname(folder)).toBe(root);
        for (const name of fs.readdirSync(folder)) fs.unlinkSync(path.join(folder, name));
        fs.writeFileSync(originalPath, await archive(installed));
    });
    afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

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

    it("deletes an update immediately without watcher events and keeps it deleted on restart", async () => {
        const store = await installUpdate();
        await store.run(deleteProfile, customizationActions.deleteProfile.build(original)).toPromise();
        const empty = { activate: { id: "" }, provision: [] } as const;
        expect(store.getState().customization).toMatchObject(empty);
        expect(fs.readdirSync(folder)).toEqual([]);
        const restarted = await start();
        expect(restarted.getState().customization).toMatchObject(empty);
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

    it("preserves a newer on-disk replacement during transfer before the watcher reports it", async () => {
        const store = await start();
        const local = await archive(replacement);
        const incoming = path.join(folder, "local.part");
        get.mockImplementationOnce(async () => {
            fs.writeFileSync(incoming, local);
            fs.renameSync(incoming, originalPath);
            return { ...success, body: Readable.from([await archive(newer)]) };
        });
        await store.run(updateProfile, id).toPromise();
        expect(fs.readFileSync(originalPath)).toEqual(local);
        expect(fs.readdirSync(folder)).toEqual([original]);
        await store.run(fileProvisionning, original, "change").toPromise();
        const [profile] = store.getState().customization.provision;
        expect(profile.version).toBe(Date.parse(replacement));
        await expect(readProfileAsset(profile, "logo.svg")).resolves.toEqual(Buffer.from(replacement));
    });

    it("removes staging and preserves the verified original when promotion fails", async () => {
        const store = await start();
        const before = store.getState().customization;
        const bytes = fs.readFileSync(originalPath);
        get.mockResolvedValueOnce({ ...success, body: Readable.from([await archive(newer)]) });
        const failure = new Error("Cannot replace installed archive");
        const rename = jest.spyOn(jest.requireActual<typeof import("node:fs")>("node:fs"), "renameSync")
            .mockImplementationOnce(() => { throw failure; });
        try {
            await expect(store.run(updateProfile, id).toPromise()).rejects.toBe(failure);
        } finally {
            rename.mockRestore();
        }
        expect(store.getState().customization).toBe(before);
        expect(fs.readdirSync(folder)).toEqual([original]);
        expect(fs.readFileSync(originalPath)).toEqual(bytes);
        await expect(readProfileAsset(before.provision[0], "logo.svg")).resolves.toEqual(Buffer.from(installed));
    });

    it.each([
        ["different id", newer],
        ["equal timestamp with different logo bytes", "2026-01-02T13:00:00+01:00"],
        ["older timestamp", fixture.created],
        ["unsigned", newer],
        ["bad signature", newer],
        ["modified resource", newer],
        ["missing logo href", newer],
        ["missing logo file", newer],
        ["not modified", undefined],
    ] as const)("keeps the original and discards the download for %s", async (reason, modified) => {
        const store = await start();
        const before = store.getState().customization;
        const bytes = fs.readFileSync(originalPath);
        if (reason === "not modified") {
            get.mockResolvedValueOnce({ url, statusCode: 304, isSuccess: false, isFailure: true });
        } else {
            const defect = reason === "equal timestamp with different logo bytes" || reason === "older timestamp" ? undefined : reason;
            get.mockResolvedValueOnce({ ...success, body: Readable.from([await archive(modified, defect)]) });
        }
        await store.run(updateProfile, id).toPromise();
        expect(get).toHaveBeenCalledWith(url, expect.anything());
        expect(store.getState().customization).toEqual(before);
        expect(fs.readdirSync(folder)).toEqual([original]);
        expect(fs.readFileSync(originalPath)).toEqual(bytes);
        await expect(readProfileAsset(before.provision[0], "logo.svg")).resolves.toEqual(Buffer.from(installed));
    });

    it("isolates a malformed signed logo during startup without losing the valid profile", async () => {
        fs.writeFileSync(path.join(folder, "malformed.thorium"), await archive(newer, "missing logo href"));
        const store = await start();
        expect(store.getState().customization).toMatchObject({
            activate: { id }, provision: [{ id, fileName: original, version: Date.parse(installed) }],
        });
    });
});
