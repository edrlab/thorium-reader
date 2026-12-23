import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { app } from "electron";
import { observeScreenReaderSupport } from "readium-desktop/main/screenReaderSupport";

jest.mock("electron", () => {
    const { EventEmitter } = jest.requireActual<typeof import("node:events")>("node:events");
    return { app: Object.assign(new EventEmitter(), { getAccessibilitySupportFeatures: jest.fn() }) };
});

beforeEach(() => {
    jest.useFakeTimers();
    app.accessibilitySupportEnabled = true;
    jest.mocked(app.getAccessibilitySupportFeatures).mockReturnValue(["webContents"]);
});

afterEach(() => {
    app.removeAllListeners();
    jest.useRealTimers();
});

test("startup queries share one deferred check for a late screen reader feature", () => {
    const changed = jest.fn();
    const query = observeScreenReaderSupport(changed, false);
    expect(query()).toBe(false);
    expect(query()).toBe(false);
    app.emit("accessibility-support-changed", {} as Electron.Event, true);
    expect(changed).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(1);

    jest.mocked(app.getAccessibilitySupportFeatures).mockReturnValue(["webContents", "screenReader"]);
    jest.advanceTimersByTime(1000);
    expect(changed.mock.calls).toEqual([[true]]);
    expect(query()).toBe(true);
    app.emit("browser-window-focus", {} as Electron.Event, {} as Electron.BrowserWindow);
    expect(changed.mock.calls).toEqual([[true]]);
    expect(jest.getTimerCount()).toBe(0);
});

test("starting Narrator after the window opens needs no extra focus event", () => {
    const changed = jest.fn();
    app.accessibilitySupportEnabled = false;
    const query = observeScreenReaderSupport(changed, false);
    expect(query()).toBe(false);
    jest.advanceTimersByTime(6000);
    expect(changed).not.toHaveBeenCalled();
    app.accessibilitySupportEnabled = true;
    jest.mocked(app.getAccessibilitySupportFeatures).mockReturnValue(["screenReader"]);
    jest.advanceTimersByTime(1000);
    expect(changed.mock.calls).toEqual([[true]]);
    expect(jest.getTimerCount()).toBe(0);
});

test("focus detects feature gains and losses after the bounded startup checks", () => {
    const changed = jest.fn();
    const query = observeScreenReaderSupport(changed, false);
    expect(query()).toBe(false);
    jest.advanceTimersByTime(15000);
    expect(jest.getTimerCount()).toBe(0);
    jest.mocked(app.getAccessibilitySupportFeatures).mockReturnValue(["screenReader"]);
    jest.advanceTimersByTime(10000);
    expect(changed).not.toHaveBeenCalled();
    app.emit("browser-window-focus", {} as Electron.Event, {} as Electron.BrowserWindow);
    jest.mocked(app.getAccessibilitySupportFeatures).mockReturnValue(["webContents"]);
    app.emit("browser-window-focus", {} as Electron.Event, {} as Electron.BrowserWindow);
    expect(changed.mock.calls).toEqual([[true], [false]]);
    expect(jest.getTimerCount()).toBe(1);

    app.accessibilitySupportEnabled = false;
    app.emit("accessibility-support-changed", {} as Electron.Event, false);
    jest.mocked(app.getAccessibilitySupportFeatures).mockReturnValue(["screenReader"]);
    expect(query()).toBe(false);
    app.emit("will-quit", {} as Electron.Event);
    expect(jest.getTimerCount()).toBe(0);
    expect(changed.mock.calls).toEqual([[true], [false]]);
});

test("Windows notices silent reader starts, stops and restarts after startup without duplicate notifications", () => {
    const changed = jest.fn();
    const query = observeScreenReaderSupport(changed, true);
    expect(query()).toBe(false);
    jest.advanceTimersByTime(60000);
    expect(changed).not.toHaveBeenCalled();
    for (const detected of [true, false, true]) {
        jest.mocked(app.getAccessibilitySupportFeatures).mockReturnValue(detected ? ["screenReader"] : ["webContents"]);
        jest.advanceTimersByTime(10000);
        expect(query()).toBe(detected);
        expect(jest.getTimerCount()).toBe(1);
    }
    expect(changed.mock.calls).toEqual([[true], [false], [true]]);
    app.emit("will-quit", {} as Electron.Event);
    expect(jest.getTimerCount()).toBe(0);
});
