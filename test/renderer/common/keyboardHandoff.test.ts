import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import { defaultKeyboardShortcuts } from "readium-desktop/common/keyboard";
import {
    ensureKeyboardListenerIsInstalled, keyDownEventHandler, keyUpEventHandler, registerKeyboardListener, unregisterKeyboardListener,
} from "readium-desktop/renderer/common/keyboard";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() } }));
jest.mock("node:os", () => ({ ...jest.requireActual<typeof import("node:os")>("node:os"), platform: () => "win32" }));

test("Ctrl+Shift survives focus moving from the reader to a guest during a shortcut without sticking", () => {
    const { window } = new JSDOM("<button>Save</button>");
    const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
    const open = jest.fn();
    try {
        Object.defineProperty(globalThis, "window", { value: window, configurable: true });
        Object.defineProperty(globalThis, "document", { value: window.document, configurable: true });
        ensureKeyboardListenerIsInstalled();
        registerKeyboardListener(false, defaultKeyboardShortcuts.FocusReaderNavigationAnnotations, open);
        for (const code of ["ControlLeft", "ShiftLeft"]) {
            document.dispatchEvent(new window.KeyboardEvent("keydown", { code, bubbles: true }));
        }
        window.dispatchEvent(new window.Event("blur"));
        const chord = { code: "KeyA", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false };
        keyDownEventHandler(chord, "BODY", {});
        keyUpEventHandler(chord, "DIV", {});
        expect(open).toHaveBeenCalledTimes(1);
        keyDownEventHandler({ ...chord, shiftKey: false, ctrlKey: false }, "BODY", {});
        keyDownEventHandler({ ...chord, altKey: true }, "BODY", {});
        keyDownEventHandler(chord, "INPUT", { type: "text" });
        expect(open).toHaveBeenCalledTimes(1);
    } finally {
        unregisterKeyboardListener(open);
        window.close();
        if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
        else Reflect.deleteProperty(globalThis, "document");
        if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
        else Reflect.deleteProperty(globalThis, "window");
    }
});
