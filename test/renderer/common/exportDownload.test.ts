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

test("dismissing a pending form aborts only its own active download, never a settled one", () => {
    const active = exportDownloadEvents("blob:active");
    const channel = exportDownloadChannel("blob:active");
    ipcRenderer.emit(channel, {}, "started");
    for (const result of ["completed", "cancelled", "interrupted"]) {
        const url = "blob:" + result;
        const terminal = exportDownloadEvents(url);
        terminal.take(() => terminal.close());
        ipcRenderer.emit(exportDownloadChannel(url), {}, "started");
        ipcRenderer.emit(exportDownloadChannel(url), {}, result);
    }
    expect(ipcRenderer.send).not.toHaveBeenCalled();
    active.close();
    active.close();
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
    expect(ipcRenderer.send).toHaveBeenCalledWith(channel, "cancel");
    expect(ipcRenderer.eventNames()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
});

test("a late start after dismissal cancels only the original export while another export completes", () => {
    const channel = exportDownloadChannel("blob:late");
    const otherChannel = exportDownloadChannel("blob:other");
    const late = exportDownloadEvents("blob:late");
    const other = exportDownloadEvents("blob:other");
    const result = jest.fn();
    other.take(result);
    late.close();
    ipcRenderer.emit(otherChannel, {}, "started");
    expect(ipcRenderer.send).not.toHaveBeenCalled();
    expect(result).not.toHaveBeenCalled();
    expect(ipcRenderer.listenerCount(channel)).toBe(1);
    ipcRenderer.emit(channel, {}, "started");
    ipcRenderer.emit(channel, {}, "started");
    ipcRenderer.emit(channel, {}, "cancelled");
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
    expect(ipcRenderer.send).toHaveBeenCalledWith(channel, "cancel");
    expect(ipcRenderer.listenerCount(channel)).toBe(0);
    expect(result).not.toHaveBeenCalled();
    ipcRenderer.emit(otherChannel, {}, "completed");
    expect(result).toHaveBeenCalledWith("completed");
    other.close();
    expect(ipcRenderer.eventNames()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
});

test("dismissal keeps the original startup deadline and releases late terminal replies without cancellation", () => {
    const blocked = exportDownloadEvents("blob:blocked");
    jest.advanceTimersByTime(14999);
    blocked.close();
    for (const result of ["completed", "cancelled", "interrupted"]) {
        const url = "blob:" + result;
        const terminal = exportDownloadEvents(url);
        terminal.close();
        ipcRenderer.emit(exportDownloadChannel(url), {}, result);
    }
    expect(ipcRenderer.eventNames()).toEqual([exportDownloadChannel("blob:blocked")]);
    expect(jest.getTimerCount()).toBe(1);
    jest.advanceTimersByTime(1);
    expect(ipcRenderer.eventNames()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    expect(ipcRenderer.send).not.toHaveBeenCalled();
});

test("disposing a document settles a pending picker and releases its listener and timer", () => {
    const picker = exportDownloadEvents("blob:picker");
    const result = jest.fn();
    picker.take(result);
    ipcRenderer.emit(exportDownloadChannel("blob:picker"), {}, "started");
    window.dispatchEvent(new Event("pagehide"));
    expect(result).toHaveBeenCalledWith("cancelled");
    picker.close();
    expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
    expect(ipcRenderer.send).toHaveBeenCalledWith(exportDownloadChannel("blob:picker"), "cancel");
    expect(ipcRenderer.eventNames()).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
});
