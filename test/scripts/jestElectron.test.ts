import { expect, it, jest } from "@jest/globals";

it("blocks direct and transitive Electron imports until the test supplies a mock", () => {
    // Avoid running Electron's installer if the Jest mapping is accidentally removed.
    expect(require.resolve("electron")).toBe(require.resolve("../../scripts/jest_electron.js"));

    const message = "Jest tried to load Electron";
    expect(() => jest.requireActual("electron")).toThrow(message);
    expect(() => jest.requireActual("readium-desktop/main/tools/error")).toThrow(message);

    const showErrorBox = jest.fn();
    jest.doMock("electron", () => ({ dialog: { showErrorBox } }));
    const { error } = jest.requireActual<typeof import("readium-desktop/main/tools/error")>("readium-desktop/main/tools/error");
    error("test", new Error("test failure"));
    expect(showErrorBox).toHaveBeenCalledWith(expect.any(String), expect.stringContaining("test failure"));
});
