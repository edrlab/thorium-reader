import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { ipcRenderer } from "electron";
import { exportDownloadChannel } from "readium-desktop/common/ipc/exportDownload";
import { exportDownloadEvents } from "readium-desktop/renderer/common/redux/sagas/readiumAnnotation/download";

jest.mock("electron", () => {
    const { EventEmitter } = jest.requireActual<typeof import("node:events")>("node:events");
    return { ipcRenderer: Object.assign(new EventEmitter(), { send: jest.fn() }) };
});

const original = Object.getOwnPropertyDescriptor(globalThis, "window");
beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(ipcRenderer.send).mockClear();
    Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true });
});
afterEach(() => {
    jest.useRealTimers();
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
});

test("only blocked starts time out, concurrently open pickers wait for their own download result", () => {
    const pending = exportDownloadEvents("blob:pending");
    const blocked = exportDownloadEvents("blob:blocked");
    const pendingResult = jest.fn();
    const blockedResult = jest.fn();
    try {
        pending.take(pendingResult);
        blocked.take(blockedResult);
        ipcRenderer.emit(exportDownloadChannel("blob:pending"), {}, "started");
        jest.advanceTimersByTime(60000);
        expect(blockedResult).toHaveBeenCalledWith("interrupted");
        expect(pendingResult).not.toHaveBeenCalled();
        ipcRenderer.emit(exportDownloadChannel("blob:blocked"), {}, "completed");
        expect(pendingResult).not.toHaveBeenCalled();
        ipcRenderer.emit(exportDownloadChannel("blob:pending"), {}, "cancelled");
        expect(pendingResult).toHaveBeenCalledWith("cancelled");
    } finally {
        pending.close();
        blocked.close();
    }
    expect(ipcRenderer.eventNames()).toHaveLength(0);
    expect(ipcRenderer.send).not.toHaveBeenCalled();
});

test("dismissing a pending form aborts only its own active download, never a settled or unstarted one", () => {
    const active = exportDownloadEvents("blob:active");
    const waiting = exportDownloadEvents("blob:waiting");
    const channel = exportDownloadChannel("blob:active");
    ipcRenderer.emit(channel, {}, "started");
    for (const result of ["completed", "cancelled", "interrupted"]) {
        const url = "blob:" + result;
        const terminal = exportDownloadEvents(url);
        terminal.take(() => terminal.close());
        ipcRenderer.emit(exportDownloadChannel(url), {}, "started");
        ipcRenderer.emit(exportDownloadChannel(url), {}, result);
    }
    waiting.close();
    expect(ipcRenderer.send).not.toHaveBeenCalled();
    active.close();
    active.close();
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
    expect(ipcRenderer.send).toHaveBeenCalledWith(channel, "cancel");
    expect(ipcRenderer.eventNames()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
});

test("disposing a document settles a pending picker and cancelling a saga releases its listener and timer", () => {
    const picker = exportDownloadEvents("blob:picker");
    const result = jest.fn();
    picker.take(result);
    ipcRenderer.emit(exportDownloadChannel("blob:picker"), {}, "started");
    window.dispatchEvent(new Event("pagehide"));
    expect(result).toHaveBeenCalledWith("cancelled");
    picker.close();
    const aborted = exportDownloadEvents("blob:aborted");
    aborted.close();
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
    expect(ipcRenderer.send).toHaveBeenCalledWith(exportDownloadChannel("blob:picker"), "cancel");
    expect(ipcRenderer.eventNames()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
});
