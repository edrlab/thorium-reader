import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { EventEmitter } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { applyMiddleware, combineReducers, legacy_createStore as createStore, type Store } from "redux";
import createSagaMiddleware, { type SagaMiddleware, type Task } from "redux-saga";
import { StreamerStatus } from "readium-desktop/common/models/streamer";
import { readerActions } from "readium-desktop/common/redux/actions";
import { streamerActions, winActions } from "readium-desktop/main/redux/actions";
import { streamerReducer } from "readium-desktop/main/redux/reducers/streamer";
import { winSessionReaderReducer } from "readium-desktop/main/redux/reducers/win/session/reader";
import { RequesetToCloseAllReadersWithTheSamePubId, saga as readerSaga } from "readium-desktop/main/redux/sagas/reader";
import { saga as streamerSaga } from "readium-desktop/main/redux/sagas/streamer";
import { saga as sessionReaderSaga } from "readium-desktop/main/redux/sagas/win/session/reader";
import { streamerRemovePublications } from "readium-desktop/main/streamer/streamerNoHttp";
import { error } from "readium-desktop/main/tools/error";

const mockWindows = new Map<string, ReaderWindow>();
const mockGetEpubPath = jest.fn<(pubId: string) => Promise<string>>();
const mockWriteJsonObj = jest.fn<() => Promise<void>>();
const mockCloseData = jest.fn<(pubId: string) => Promise<void>>();

// Jest does not run the Webpack macro transform; use the runtime typed effects.
jest.mock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
jest.mock("electron", () => ({ app: { getPath: () => "" } }));
jest.mock("readium-desktop/common/services/translator", () => ({}));
jest.mock("readium-desktop/main/db/sqlite/note", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/opdsProgression", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/publication/clipboardCopy", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/publication/openPublication", () => ({}));
jest.mock("readium-desktop/main/redux/sagas/win/browserWindow/createReaderWindow", () => ({}));
jest.mock("readium-desktop/main/services/opdsProgression", () => ({}));
jest.mock("readium-desktop/main/streamer/streamerNoHttp", () => ({ streamerRemovePublications: jest.fn() }));
jest.mock("readium-desktop/main/tools/error", () => ({ error: jest.fn() }));
jest.mock("readium-desktop/main/di", () => ({
    closeProcessLock: { isLock: false },
    deleteReaderWindowInDi: (id: string) => mockWindows.delete(id),
    diMainGet: () => ({
        getPublicationEpubPath: mockGetEpubPath,
        writeJsonObj: mockWriteJsonObj,
        close: mockCloseData,
    }),
    getLibraryWindowFromDi: (): undefined => undefined,
    getReaderWindowFromDi: (id: string) => mockWindows.get(id),
}));

class ReaderWindow extends EventEmitter {
    public closed = false;
    public webContents = { isDestroyed: () => this.closed };
    public isDestroyed = () => this.closed;
    public isMaximized = () => false;
    public getBounds = () => ({ x: 0, y: 0, width: 800, height: 600 });
    public close = () => {
        this.emit("close");
        this.closed = true;
    };
}

const bookA = "11111111-1111-4111-8111-111111111111";
const bookB = "22222222-2222-4222-8222-222222222222";
const window1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const window2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const window3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const removePublications = jest.mocked(streamerRemovePublications);
let middleware: SagaMiddleware;
let store: Store;
let tasks: Task[];

const openReader = (windowIdentifier: string, publicationIdentifier: string) => {
    const readerWindow = new ReaderWindow();
    mockWindows.set(windowIdentifier, readerWindow);
    store.dispatch(streamerActions.publicationOpenSuccess.build(publicationIdentifier, "manifest.json"));
    store.dispatch({
        type: winActions.session.registerReader.ID,
        payload: { readerWindow, windowIdentifier, publicationIdentifier },
    });
    return readerWindow;
};
const requestClose = (windowIdentifier: string, publicationIdentifier: string) =>
    store.dispatch(readerActions.closeRequest.build(windowIdentifier, publicationIdentifier));
const openPublications = () => store.getState().streamer.openPublicationCounter;
const settle = () => wait(10);

describe("closing reader windows", () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockWindows.clear();
        mockGetEpubPath.mockImplementation(async (pubId) => `${pubId}.epub`);
        mockWriteJsonObj.mockResolvedValue(undefined);
        middleware = createSagaMiddleware();
        store = createStore(combineReducers({
            settings: (state = {}) => state,
            streamer: streamerReducer,
            win: combineReducers({ session: combineReducers({ reader: winSessionReaderReducer }) }),
        }), applyMiddleware(middleware));
        tasks = [readerSaga(), streamerSaga(), sessionReaderSaga()].map((effect) => middleware.run(function*() {
            yield effect;
        }));
        store.dispatch(streamerActions.startSuccess.build("thoriumhttps://0.0.0.0"));
    });
    afterEach(() => {
        tasks.forEach((task) => task.cancel());
        expect(error).not.toHaveBeenCalled();
    });

    it.each([
        ["the close action", () => requestClose(window1, bookA)],
        ["a repeated close action", () => {
            requestClose(window1, bookA);
            requestClose(window1, bookA);
        }],
        ["the window itself", () => mockWindows.get(window1).close()],
    ])("keeps a publication until its last window closes: %s", async (_name, closeFirst) => {
        const first = openReader(window1, bookA);
        openReader(window2, bookA);

        closeFirst();
        await settle();
        expect(first.closed).toBe(true);
        expect(removePublications).not.toHaveBeenCalled();
        expect(mockCloseData).not.toHaveBeenCalled();
        expect(openPublications()).toEqual({ [bookA]: 1 });

        requestClose(window2, bookA);
        await settle();
        expect(removePublications.mock.calls).toEqual([[[`${bookA}.epub`]]]);
        expect(mockCloseData.mock.calls).toEqual([[bookA]]);
        expect(store.getState().streamer.status).toBe(StreamerStatus.Stopped);
    });

    it("releases a publication once when all its windows close together", async () => {
        openReader(window1, bookA);
        openReader(window2, bookA);
        openReader(window3, bookB);

        await middleware.run(RequesetToCloseAllReadersWithTheSamePubId, bookA).toPromise();
        await settle();
        expect([...mockWindows.keys()]).toEqual([window3]);
        expect(removePublications.mock.calls).toEqual([[[`${bookA}.epub`]]]);
        expect(mockCloseData.mock.calls).toEqual([[bookA]]);
        expect(openPublications()).toEqual({ [bookB]: 1 });
    });

    it("closes two publications independently while a path lookup is pending", async () => {
        let resolvePathA: (path: string) => void;
        mockGetEpubPath.mockImplementation((pubId) => pubId === bookA
            ? new Promise((resolve) => { resolvePathA = resolve; })
            : Promise.resolve(`${pubId}.epub`));
        const readerA = openReader(window1, bookA);
        const readerB = openReader(window2, bookB);

        requestClose(window1, bookA);
        await settle();
        expect(readerA.closed).toBe(true);
        expect(readerB.closed).toBe(false);

        requestClose(window2, bookB);
        await settle();
        resolvePathA(`${bookA}.epub`);
        await settle();
        expect(removePublications.mock.calls).toEqual([[[`${bookB}.epub`]], [[`${bookA}.epub`]]]);
        expect(mockCloseData.mock.calls).toEqual([[bookA], [bookB]]);
        expect(openPublications()).toEqual({});
        expect(store.getState().streamer.status).toBe(StreamerStatus.Stopped);
    });

    it("closes the window and drops its reference when the path lookup fails", async () => {
        const failure = new Error("cannot find book.epub");
        mockGetEpubPath.mockRejectedValueOnce(failure);
        const readerA = openReader(window1, bookA);
        const readerB = openReader(window2, bookB);

        requestClose(window1, bookA);
        await settle();
        expect(readerA.closed).toBe(true);
        expect(readerB.closed).toBe(false);
        expect(jest.mocked(error).mock.calls).toEqual([[expect.stringContaining("publicationCloseRequest"), failure]]);
        jest.mocked(error).mockClear();
        expect(openPublications()).toEqual({ [bookB]: 1 });

        requestClose(window2, bookB);
        await settle();
        expect(removePublications.mock.calls).toEqual([[[`${bookB}.epub`]]]);
        expect(mockCloseData.mock.calls).toEqual([[bookA], [bookB]]);
        expect(store.getState().streamer.status).toBe(StreamerStatus.Stopped);
    });

    it("keeps a publication that is opened again during the path lookup", async () => {
        let resolvePath: (path: string) => void;
        mockGetEpubPath.mockReturnValueOnce(new Promise((resolve) => { resolvePath = resolve; }));
        openReader(window1, bookA).close();
        await settle();

        openReader(window2, bookA);
        resolvePath(`${bookA}.epub`);
        await settle();
        expect(removePublications).not.toHaveBeenCalled();
        expect(openPublications()).toEqual({ [bookA]: 1 });
    });

    it("releases a publication when saving the window position hangs", async () => {
        let endSave: () => void;
        mockWriteJsonObj.mockReturnValue(new Promise((resolve) => { endSave = resolve; }));
        openReader(window1, bookA).close();
        await settle();
        expect(removePublications).not.toHaveBeenCalled();

        await wait(200);
        expect(removePublications.mock.calls).toEqual([[[`${bookA}.epub`]]]);
        expect(openPublications()).toEqual({});
        expect(mockCloseData).not.toHaveBeenCalled();
        // Quitting waits for the readers in the session, so the save can end.
        expect(Object.keys(store.getState().win.session.reader)).toEqual([window1]);

        endSave();
        await settle();
        expect(mockCloseData.mock.calls).toEqual([[bookA]]);
        expect(store.getState().win.session.reader).toEqual({});
    });

    it("keeps the data file of a released book that is opened again during the save", async () => {
        let endSave: () => void;
        mockWriteJsonObj.mockReturnValueOnce(new Promise((resolve) => { endSave = resolve; }));
        openReader(window1, bookA).close();
        await wait(200);
        expect(removePublications).toHaveBeenCalledTimes(1);

        openReader(window2, bookA);
        endSave();
        await settle();
        expect(mockCloseData).not.toHaveBeenCalled();

        requestClose(window2, bookA);
        await settle();
        expect(mockCloseData.mock.calls).toEqual([[bookA]]);
    });

    it("closes the data file once, after the last of several saves", async () => {
        let endSave: () => void;
        mockWriteJsonObj.mockReturnValueOnce(new Promise((resolve) => { endSave = resolve; }));
        openReader(window1, bookA).close();
        const second = openReader(window2, bookA);
        await wait(200);
        second.close();
        await settle();
        expect(removePublications).toHaveBeenCalledTimes(1);
        expect(mockCloseData).not.toHaveBeenCalled();

        endSave();
        await settle();
        expect(mockCloseData.mock.calls).toEqual([[bookA]]);
    });
});
