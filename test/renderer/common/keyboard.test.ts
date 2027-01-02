import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { ipcRenderer } from "electron";
import { winIpc } from "readium-desktop/common/ipc";
import { defaultKeyboardShortcuts } from "readium-desktop/common/keyboard";
import {
    ensureKeyboardListenerIsInstalled, keyDownEventHandler, keyUpEventHandler,
    registerKeyboardListener, setAppZoomShortcuts, unregisterKeyboardListener,
} from "readium-desktop/renderer/common/keyboard";
import { installLibraryDom } from "../library/libraryDom";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn(), send: jest.fn() } }));

let restore: () => void;
beforeEach(() => {
    restore = installLibraryDom();
    ensureKeyboardListenerIsInstalled();
});
afterEach(() => {
    setAppZoomShortcuts();
    jest.clearAllMocks();
    restore();
});

test.each(["reader", "webview"])("%s consumes Shift-first reset releases and leaves the next Ctrl+0 for the book", source => {
    const resetBook = jest.fn();
    registerKeyboardListener(true, defaultKeyboardShortcuts.FXLZoomReset, resetBook);
    setAppZoomShortcuts({
        ...defaultKeyboardShortcuts, AppZoomReset: { control: true, shift: true, key: "Digit0" },
    }, "reader");
    const key = (type: "keydown" | "keyup", code: string, shiftKey = false, repeat = false) => {
        const event = { code, shiftKey, repeat, ctrlKey: true, metaKey: false, altKey: false };
        if (source === "webview") {
            const handler = type === "keydown" ? keyDownEventHandler : keyUpEventHandler;
            handler(event, "BODY", {});
        } else {
            document.dispatchEvent(new KeyboardEvent(type, event));
        }
    };
    try {
        key("keydown", "ControlLeft");
        key("keydown", "ShiftLeft", true);
        key("keydown", "Digit0", true);
        key("keyup", "ShiftLeft");
        key("keydown", "Digit0", false, true);
        key("keyup", "Digit0");
        expect(ipcRenderer.send).toHaveBeenCalledTimes(1);
        expect(ipcRenderer.send).toHaveBeenCalledWith(winIpc.APP_ZOOM_CHANNEL, "AppZoomReset");
        expect(resetBook).not.toHaveBeenCalled();
        key("keydown", "Digit0");
        key("keyup", "Digit0");
        expect(resetBook).toHaveBeenCalledTimes(1);
    } finally {
        unregisterKeyboardListener(resetBook);
    }
});

test("reader, bookshelf and catalog shortcuts reserve zoom keys and aliases only in their own scope", () => {
    const { AppZoomIn, AppZoomOut } = defaultKeyboardShortcuts;
    const shortcuts = {
        ...defaultKeyboardShortcuts,
        ToggleScreenReaderOptimize: AppZoomOut,
        FocusReaderSettings: { ...AppZoomOut, key: "NumpadSubtract" },
        NavigateNextLibraryPage: { ...AppZoomIn, shift: true },
        NavigateNextOPDSPage: { ...AppZoomIn, key: "NumpadAdd" },
    };
    const reserved = {
        reader: ["NumpadSubtract"],
        bookshelf: ["Minus", "Equal"],
        catalogs: ["Minus", "NumpadAdd"],
    };
    for (const scope of ["reader", "bookshelf", "catalogs"] as const) {
        setAppZoomShortcuts(shortcuts, scope);
        for (const code of ["Minus", "NumpadSubtract", "Equal", "NumpadAdd"]) {
            const init = { code, ctrlKey: AppZoomIn.control, metaKey: AppZoomIn.meta, shiftKey: code === "Equal" };
            const event = new KeyboardEvent("keydown", { ...init, cancelable: true });
            document.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(!reserved[scope].includes(code));
            document.dispatchEvent(new KeyboardEvent("keyup", init));
        }
    }
    expect(ipcRenderer.send).toHaveBeenCalledTimes(7);
});
