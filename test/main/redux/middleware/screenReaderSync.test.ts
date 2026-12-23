import { expect, jest, test } from "@jest/globals";
import { app } from "electron";
import { syncIpc } from "readium-desktop/common/ipc";
import { SenderType } from "readium-desktop/common/models/sync";
import { screenReaderActions } from "readium-desktop/common/redux/actions";
import { screenReaderReducer } from "readium-desktop/common/redux/reducers/screenReader";
import { getLibraryWindowFromDi, getReaderWindowFromDi } from "readium-desktop/main/di";
import { reduxSyncMiddleware } from "readium-desktop/main/redux/middleware/sync";

jest.mock("electron", () => ({ app: { getAccessibilitySupportFeatures: jest.fn() } }));
jest.mock("readium-desktop/main/di", () => ({ getLibraryWindowFromDi: jest.fn(), getReaderWindowFromDi: jest.fn() }));
jest.mock("readium-desktop/common/services/serializer", () => ({ ActionSerializer: { serialize: (action: unknown) => action } }));

test.each([
    { enabled: true, features: ["screenReader"], effective: true, dropFeature: true },
    { enabled: true, features: ["webContents", "screenReader"], effective: true },
    { enabled: false, features: ["screenReader"], effective: false },
    { enabled: true, features: ["webContents"], effective: false },
])("screen reader preference updates open windows with OS support $enabled and $features", ({ enabled, features, effective, dropFeature }) => {
    app.accessibilitySupportEnabled = enabled;
    jest.mocked(app.getAccessibilitySupportFeatures).mockReturnValue(features);
    const makeWindow = (crashed = false) => ({
        isDestroyed: () => false,
        webContents: { isDestroyed: () => false, isCrashed: () => crashed, send: jest.fn() },
    });
    const library = makeWindow();
    const readers = { first: makeWindow(), closed: makeWindow(true), last: makeWindow() };
    jest.mocked(getLibraryWindowFromDi).mockReturnValue(library as never);
    jest.mocked(getReaderWindowFromDi).mockImplementation(id => readers[id as keyof typeof readers] as never);
    const state = {
        screenReader: { activate: false, denied: false },
        win: { session: {
            library: { identifier: "library" },
            reader: Object.keys(readers).map(identifier => ({ identifier })),
        } },
    };
    const store = { getState: () => state } as unknown as Parameters<typeof reduxSyncMiddleware>[0];
    const send = reduxSyncMiddleware(store)(action => {
        state.screenReader = screenReaderReducer(state.screenReader, action as screenReaderActions.save.TAction);
        return action;
    });
    for (const [value, denied] of [[false, true], [true, false], [true, false], [false, false], [false, false], [true, false]]) {
        if (dropFeature && !value && state.screenReader.activate) {
            // The OS may stop reporting the feature without a general support event or a window focus change.
            jest.mocked(app.getAccessibilitySupportFeatures).mockReturnValue(["webContents"]);
        }
        send({
            ...screenReaderActions.save.build(value, denied),
            sender: { type: SenderType.Renderer, identifier: "library" },
        });
    }
    const events = [
        ["accessibility-support-changed", effective],
        ["accessibility-support-changed", false],
        ["accessibility-support-changed", effective && !dropFeature],
    ];
    expect(library.webContents.send.mock.calls).toEqual(events);
    for (const reader of [readers.first, readers.last]) {
        const calls = reader.webContents.send.mock.calls;
        expect(calls.filter(([channel]) => channel === syncIpc.CHANNEL)).toHaveLength(6);
        expect(calls.filter(([channel]) => channel !== syncIpc.CHANNEL)).toEqual(events);
    }
    expect(readers.closed.webContents.send).not.toHaveBeenCalled();
});
