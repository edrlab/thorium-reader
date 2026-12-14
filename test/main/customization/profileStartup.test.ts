import { afterEach, expect, it, jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import type { ICustomizationManifest } from "readium-desktop/common/readium/customization/manifest";
import { verifyProfileArchive } from "readium-desktop/common/readium/customization/profileArchive";
import {
    customizationPackageProvisioningFromFolder, customizationWellKnownFolder, PROFILE_STAGE_LIMIT_MS,
} from "readium-desktop/main/customization/provisioning";

jest.mock("node:fs", () => ({
    ...jest.requireActual<typeof import("node:fs")>("node:fs"),
    existsSync: () => true,
    promises: { lstat: async () => ({ isFile: () => true }) },
    readdirSync: () => ["stalled.thorium", "valid.thorium"].map((name) => ({ name, isFile: () => true })),
}));
jest.mock("readium-desktop/common/constant", () => ({ USER_DATA_FOLDER: "test" }));
jest.mock("readium-desktop/common/readium/customization/profileArchive", () => ({
    ...jest.requireActual<typeof import("readium-desktop/common/readium/customization/profileArchive")>(
        "readium-desktop/common/readium/customization/profileArchive",
    ),
    verifyProfileArchive: jest.fn(),
}));
jest.mock("readium-desktop/preprocessor-directives", () => ({ _CUSTOMIZATION_PROFILE_PUB_KEY: "test" }));
jest.mock("../../../src/main/di", () => ({}));
jest.mock("@r2-lcp-js/serializable", () => ({}));
jest.mock("@r2-opds-js/opds/opds2/opds2-publication", () => ({}));

afterEach(() => {
    jest.useRealTimers();
});

it("continues startup after a stalled archive and ignores its late, newer version", async () => {
    jest.useFakeTimers();
    const manifest: ICustomizationManifest = JSON.parse(readFileSync("test/customization/profile/troublion/manifest.json", "utf8"));
    manifest.images = [];
    const verify = jest.mocked(verifyProfileArchive);
    let finish: (result: Awaited<ReturnType<typeof verifyProfileArchive>>) => void;
    verify.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    verify.mockResolvedValueOnce({ manifest, digests: new Map() });

    const scan = customizationPackageProvisioningFromFolder(customizationWellKnownFolder);
    await jest.advanceTimersByTimeAsync(0);
    const { signal } = verify.mock.calls[0][3];
    await jest.advanceTimersByTimeAsync(PROFILE_STAGE_LIMIT_MS - 1);
    expect(verify).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(signal.aborted).toBe(true);
    expect(verify).toHaveBeenCalledTimes(2);
    const [profiles, errors] = await scan;
    expect(profiles).toMatchObject([{ fileName: "valid.thorium", id: manifest.identifier }]);
    expect(errors).toMatchObject([{ fileName: "stalled.thorium", error: true, timedOut: true }]);
    expect(jest.getTimerCount()).toBe(0);

    finish({ manifest: { ...manifest, modified: "2030-01-01T00:00:00Z" }, digests: new Map() });
    await jest.advanceTimersByTimeAsync(0);
    expect(profiles).toMatchObject([{ fileName: "valid.thorium" }]);
    expect(errors).toHaveLength(1);
});
