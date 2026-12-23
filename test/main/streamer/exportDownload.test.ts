import { expect, jest, test } from "@jest/globals";
import { EventEmitter } from "node:events";
import { exportDownloadChannel } from "readium-desktop/common/ipc/exportDownload";
import { labelExportDialog, trackExportDownload } from "readium-desktop/main/streamer/exportDownload";

test("the native picker names only Thorium exports and keeps existing dialog options", () => {
    const options = { defaultPath: "Notes", filters: [{ name: "HTML", extensions: ["html"] }] };
    const item = {
        getURL: () => "blob:filex://0.0.0.0/123",
        getFilename: () => "Édition ٢.html",
        getSaveDialogOptions: () => options,
        setSaveDialogOptions: jest.fn(),
    };
    for (const url of ["https://example.org/123", "blob:https://example.org/123", "blob:filex://0.0.0.0.example/123"]) {
        labelExportDialog({ ...item, getURL: () => url }, "Enregistrer sous");
    }
    labelExportDialog({ ...item, getSaveDialogOptions: () => ({ ...options, title: "Special export" }) }, "Save as");
    expect(item.setSaveDialogOptions).not.toHaveBeenCalled();

    labelExportDialog(item, "Enregistrer sous");
    expect(item.setSaveDialogOptions).toHaveBeenCalledWith({ ...options, title: "Enregistrer sous — Édition ٢.html" });
    labelExportDialog({ ...item, getFilename: () => "" }, "Save as");
    expect(item.setSaveDialogOptions).toHaveBeenLastCalledWith({ ...options, title: "Save as" });
});

function makeFrame() {
    return { isDestroyed: () => false, detached: false, send: jest.fn(), ipc: new EventEmitter() as Electron.IpcMain };
}

test.each(["completed", "cancelled", "interrupted"])("only the initiating frame receives a native %s result", async state => {
    const item = new EventEmitter() as Electron.DownloadItem;
    item.getURL = () => "blob:filex://0.0.0.0/notes";
    const frame = makeFrame();
    const channel = exportDownloadChannel(item.getURL());
    trackExportDownload({ defaultPrevented: false }, item, frame);
    await Promise.resolve();
    item.emit("updated", {}, "progressing");
    expect(frame.send.mock.calls).toEqual([[channel, "started"]]);
    item.emit("done", {}, state);
    expect(frame.send.mock.calls).toEqual([[channel, "started"], [channel, state]]);
    expect(frame.ipc.listenerCount(channel)).toBe(0);
});

test("only the initiating frame can abort a started export once, without affecting concurrent or completed writes", async () => {
    const frame = makeFrame();
    const first = new EventEmitter() as Electron.DownloadItem;
    first.getURL = () => "blob:filex://0.0.0.0/first";
    first.getState = () => "progressing";
    first.cancel = jest.fn();
    const second = new EventEmitter() as Electron.DownloadItem;
    second.getURL = () => "blob:filex://0.0.0.0/second";
    second.getState = () => "progressing";
    second.cancel = jest.fn();
    const firstChannel = exportDownloadChannel(first.getURL());
    const secondChannel = exportDownloadChannel(second.getURL());
    trackExportDownload({ defaultPrevented: false }, first, frame);
    trackExportDownload({ defaultPrevented: false }, second, frame);
    frame.ipc.emit(firstChannel, { senderFrame: frame }, "cancel");
    await Promise.resolve();
    frame.ipc.emit(firstChannel, { senderFrame: makeFrame() }, "cancel");
    frame.ipc.emit(firstChannel, { senderFrame: null }, "cancel");
    frame.ipc.emit(firstChannel, { senderFrame: frame }, "started");
    expect(first.cancel).not.toHaveBeenCalled();
    frame.ipc.emit(firstChannel, { senderFrame: frame }, "cancel");
    frame.ipc.emit(firstChannel, { senderFrame: frame }, "cancel");
    expect(first.cancel).toHaveBeenCalledTimes(1);
    expect(second.cancel).not.toHaveBeenCalled();
    expect(frame.ipc.eventNames()).toEqual([secondChannel]);
    first.emit("done", {}, "cancelled");
    // The native download may finish before the renderer receives its result.
    second.getState = () => "completed";
    frame.ipc.emit(secondChannel, { senderFrame: frame }, "cancel");
    second.emit("done", {}, "completed");
    expect(second.cancel).not.toHaveBeenCalled();
    expect(frame.ipc.eventNames()).toHaveLength(0);
    expect(frame.send).toHaveBeenLastCalledWith(secondChannel, "completed");
});

test("prevented and resumable downloads settle once, with no callbacks into detached documents", async () => {
    const item = new EventEmitter() as Electron.DownloadItem;
    item.getURL = () => "blob:https://example.org/other";
    const frame = makeFrame();
    const event = { defaultPrevented: false };
    trackExportDownload(event, item, frame);
    expect(item.listenerCount("done")).toBe(0);
    item.getURL = () => "blob:filex://0.0.0.0/notes";
    const channel = exportDownloadChannel(item.getURL());
    trackExportDownload(event, item, frame);
    event.defaultPrevented = true;
    await Promise.resolve();
    item.emit("done", {}, "interrupted");
    expect(frame.send.mock.calls).toEqual([[channel, "cancelled"]]);
    expect(frame.ipc.listenerCount(channel)).toBe(0);

    frame.send.mockClear();
    trackExportDownload({ defaultPrevented: false }, item, frame);
    await Promise.resolve();
    item.emit("updated", {}, "interrupted");
    expect(frame.ipc.listenerCount(channel)).toBe(0);
    item.emit("done", {}, "cancelled");
    expect(frame.send.mock.calls).toEqual([[channel, "started"], [channel, "interrupted"]]);

    frame.send.mockClear();
    trackExportDownload({ defaultPrevented: false }, item, frame);
    await Promise.resolve();
    frame.detached = true;
    item.emit("done", {}, "completed");
    expect(frame.send.mock.calls).toEqual([[channel, "started"]]);
    expect(frame.ipc.listenerCount(channel)).toBe(0);
});
