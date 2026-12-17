import { afterAll, beforeEach, expect, jest } from "@jest/globals";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buffer } from "node:stream/consumers";
import { applyMiddleware, combineReducers, createStore, type UnknownAction } from "redux";
import createSagaMiddleware from "redux-saga";
import { ZipFile } from "yazl";
import type { ICustomizationManifest } from "readium-desktop/common/readium/customization/manifest";
import { profileContentHash, profileSignatureAlgorithm } from "readium-desktop/common/readium/customization/profileArchive";
import { profileContentHashAlgorithm } from "readium-desktop/common/readium/customization/profile.schema";
import { customizationActions, toastActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageActivatingLockReducer } from "readium-desktop/common/redux/reducers/customization/lock";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import { customizationPackageUpdatesReducer } from "readium-desktop/common/redux/reducers/customization/updates";
import { httpGet } from "readium-desktop/main/network/http";

jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({}));
jest.mock("nanoid", () => ({ nanoid: (size = 21) => randomUUID().replaceAll("-", "").slice(0, size) }));
jest.mock("readium-desktop/main/network/http", () => ({ httpGet: jest.fn() }));
jest.mock("readium-desktop/main/redux/sagas/opdsAuthentication", () => ({}));
jest.mock("readium-desktop/main/tools/error", () => ({}));
jest.mock("readium-desktop/common/services/translator", () => ({ getTranslator: () => ({ translate: (key: string) => key }) }));
jest.mock("../../../src/main/di", () => ({}));
jest.mock("@r2-lcp-js/serializable", () => ({}));
jest.mock("@r2-opds-js/opds/opds2/opds2-publication", () => ({}));

export const root = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-profile-updates-"));
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "secp521r1" });
const key = publicKey.export({ type: "spki", format: "pem" });
jest.doMock("readium-desktop/common/constant", () => ({ USER_DATA_FOLDER: root }));
jest.doMock("readium-desktop/preprocessor-directives", () => ({ _APP_VERSION: "3.6.0-beta.1", _CUSTOMIZATION_PROFILE_PUB_KEY: key }));
export const { customizationWellKnownFolder: folder, readProfileAsset } =
    jest.requireActual<typeof import("readium-desktop/main/customization/provisioning")>("readium-desktop/main/customization/provisioning");
export const { sagaCustomizationProfileProvisioning, updateProfile, deleteProfile, fileProvisionning, acquireProvisionsActivates, reconcileProfiles } =
    jest.requireActual<typeof import("readium-desktop/main/redux/sagas/customization")>("readium-desktop/main/redux/sagas/customization");

export const fixture: ICustomizationManifest = JSON.parse(fs.readFileSync("test/customization/profile/troublion/manifest.json", "utf8"));
export const id = fixture.identifier;
export const url = "https://example.org/profile.thorium";
export const installed = "2026-01-02T12:00:00Z";
export const newer = "2026-01-03T12:00:00Z";
export const replacement = "2026-01-04T12:00:00Z";
export const original = "original.thorium";
export const originalPath = path.join(folder, original);
export const get = jest.mocked(httpGet);
export const success = { url, statusCode: 200, isSuccess: true, isFailure: false };

type Defect = "different id" | "unsigned" | "bad signature" | "modified resource" |
    "missing logo href" | "missing logo file" | "missing alternate logo";

export function archive(modified: string, defect?: Defect, self = url) {
    const logo = Buffer.from(modified);
    const href = defect === "missing logo file" ? "absent.svg" : "logo.svg";
    const manifest = {
        ...fixture, modified,
        identifier: defect === "different id" ? "https://example.org/another" : id,
        links: [{ rel: "self", href: self }],
        images: [
            { rel: "logo", href: defect === "missing logo href" ? undefined : href },
            ...(defect === "missing alternate logo" ? [{ rel: "logo", href: "wide.svg", width: 240, height: 60 }] : []),
        ],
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

export async function start() {
    const middleware = createSagaMiddleware({ onError: () => undefined });
    const store = createStore(combineReducers({
        toast: (state: Partial<toastActions.openRequest.Payload> = {}, action: UnknownAction) =>
            action.type === toastActions.openRequest.ID ? (action as toastActions.openRequest.TAction).payload : state,
        customization: combineReducers({
            activate: customizationPackageActivatingReducer,
            lock: customizationPackageActivatingLockReducer,
            provision: customizationPackageProvisioningReducer,
            updates: customizationPackageUpdatesReducer,
        }),
    }), applyMiddleware(middleware));
    store.dispatch(customizationActions.activating.build(id));
    await middleware.run(sagaCustomizationProfileProvisioning).toPromise();
    return { ...store, run: middleware.run };
}

export function setupProfiles() {
    beforeEach(async () => {
        get.mockReset();
        expect(path.dirname(folder)).toBe(root);
        for (const name of fs.readdirSync(folder)) fs.unlinkSync(path.join(folder, name));
        fs.writeFileSync(originalPath, await archive(installed));
    });
    afterAll(() => fs.rmSync(root, { recursive: true, force: true }));
}
