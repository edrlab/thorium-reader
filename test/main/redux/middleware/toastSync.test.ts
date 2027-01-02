import { beforeEach, describe, expect, it, jest } from "@jest/globals";
jest.mock("readium-desktop/main/di", () => ({ getLibraryWindowFromDi: jest.fn(), getReaderWindowFromDi: jest.fn() }));
jest.mock("readium-desktop/common/services/serializer", () => ({ ActionSerializer: { serialize: (action: unknown) => action } }));
import { getLibraryWindowFromDi, getReaderWindowFromDi } from "readium-desktop/main/di";
import { build } from "readium-desktop/common/redux/actions/toast/openRequest";
import { customizationActions, readerActions } from "readium-desktop/common/redux/actions";
import { SenderType } from "readium-desktop/common/models/sync";
import { ToastType } from "readium-desktop/common/models/toast";
import { reduxSyncMiddleware } from "readium-desktop/main/redux/middleware/sync";

const makeWindow = () => ({
    isDestroyed: () => false,
    webContents: {
        isDestroyed: () => false,
        isCrashed: () => false,
        mainFrame: { isDestroyed: () => false },
        send: jest.fn(),
    },
});
const windows = { library: makeWindow(), "reader-1": makeWindow(), "reader-2": makeWindow() };
const store = {
    dispatch: jest.fn(),
    getState: () => ({
        customization: { lock: { state: "ACTIVATING", lockInfo: { id: "profile", uuid: "current" } } },
        win: { session: {
            library: { identifier: "library" },
            reader: {
                first: { identifier: "reader-1", publicationIdentifier: "book-1" },
                second: { identifier: "reader-2", publicationIdentifier: "book-1" },
            },
        } },
    }),
} as unknown as Parameters<typeof reduxSyncMiddleware>[0];

describe("library and reader IPC synchronization", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.mocked(getLibraryWindowFromDi).mockReturnValue(windows.library as never);
        jest.mocked(getReaderWindowFromDi).mockImplementation((id) => windows[id as keyof typeof windows] as never);
    });
    it("delivers a note insert result only to the saving window even with two readers of the same book", () => {
        const send = reduxSyncMiddleware(store)(jest.fn());
        const result = readerActions.note.insertResult.build("reader-2", {
            uuid: "note", outcome: "matched", attemptId: "attempt-2",
            note: { uuid: "note", index: 1, created: 1, group: "annotation", drawType: 0, color: { red: 255, green: 255, blue: 0 } },
        });
        send(result);
        // A late reply for a closed window must never fall back to another reader.
        send(readerActions.note.insertResult.build("closed-reader", { uuid: "other", outcome: "failed", attemptId: "attempt-1" }));
        expect(windows.library.webContents.send).not.toHaveBeenCalled();
        expect(windows["reader-1"].webContents.send).not.toHaveBeenCalled();
        expect(windows["reader-2"].webContents.send).toHaveBeenCalledTimes(1);
        expect(windows["reader-2"].webContents.send.mock.calls[0][1]).toMatchObject({ payload: { action: result } });
    });
    it("only sends main-owned profile check results to the library", () => {
        const next = jest.fn();
        const send = reduxSyncMiddleware(store)(next);
        const status = customizationActions.updateStatus.build({
            id: "profile", requestId: "attempt", revision: "verified", status: "checking",
        });
        send({ ...status, sender: { type: SenderType.Renderer, identifier: "library" } });
        expect(next).not.toHaveBeenCalled();
        send(status);
        expect(next).toHaveBeenCalledWith(status);
        expect(windows.library.webContents.send).toHaveBeenCalledTimes(1);
        expect(windows.library.webContents.send.mock.calls[0][1]).toMatchObject({ payload: { action: status } });
        expect(getReaderWindowFromDi).not.toHaveBeenCalled();
    });
    it("drops a stale library acknowledgement before it can unlock the main process or either reader", () => {
        const next = jest.fn();
        const send = reduxSyncMiddleware(store)(next);
        const sender = { type: SenderType.Renderer, identifier: "library" };
        send({ ...customizationActions.activating.build("stale"), sender });
        send({ ...customizationActions.lock.build("IDLE"), sender });
        send({ ...customizationActions.lock.releaseActivation("old"), sender });
        expect(next).not.toHaveBeenCalled();
        for (const window of Object.values(windows)) expect(window.webContents.send).not.toHaveBeenCalled();

        const current = { ...customizationActions.lock.releaseActivation("current"), sender };
        send(current);
        expect(next).toHaveBeenCalledWith(current);
        expect(windows.library.webContents.send).not.toHaveBeenCalled();
        for (const reader of [windows["reader-1"], windows["reader-2"]]) {
            expect(reader.webContents.send).toHaveBeenCalledTimes(1);
            expect(reader.webContents.send.mock.calls[0][1]).toMatchObject({ payload: { action: current } });
        }
    });
    it.each([
        [build(ToastType.Error, "Failed"), "library"],
        [build(ToastType.Error, "Failed", undefined, undefined, "Error: original stack"), "library"],
        [build(ToastType.Error, "Failed", "book-1"), "reader-1"],
        [build(ToastType.Error, "Failed", "book-1", "reader-2"), "reader-2"],
        [build(ToastType.Error, "Failed", "book-1", "closed-reader"), "reader-1"],
    ] as const)("delivers %j to exactly %s", (action, expected) => {
        const next = jest.fn();
        reduxSyncMiddleware(store)(next)(action);
        for (const [id, win] of Object.entries(windows)) {
            expect(win.webContents.send).toHaveBeenCalledTimes(id === expected ? 1 : 0);
            if (id === expected) expect(win.webContents.send.mock.calls[0][1]).toMatchObject({ payload: { action } });
        }
        expect(next).toHaveBeenCalledWith(action);
    });
});
