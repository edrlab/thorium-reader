import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";

import { R2_EVENT_FOCUS_READING_LOC } from "@r2-navigator-js/electron/common/events";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() } }));

test("a loading chapter accepts host focus without targeting a detached guest, ambiguous spread or unready DOM", async () => {
    const { window } = new JSDOM('<a href="#main">Skip</a><webview tabindex="0"></webview>');
    const { document } = window;
    const skip = document.querySelector("a");
    const view = Object.assign(document.querySelector<HTMLElement>("webview"), {
        READIUM2: { DOMisReady: false }, send: jest.fn<(channel: string) => Promise<void>>().mockResolvedValue(undefined),
    });
    const active: HTMLElement[] = [view];
    const READIUM2 = { getActiveWebViews: () => active, getFirstOrSecondWebView: () => view };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: { document, READIUM2 } });
    try {
        const { keyboardFocusRequest } = await import("@r2-navigator-js/electron/renderer/location");
        skip.focus();
        keyboardFocusRequest(true);
        expect(document.activeElement).toBe(skip);
        active.push(document.createElement("webview"));
        keyboardFocusRequest(false);
        expect(document.activeElement).toBe(skip);

        active.pop();
        keyboardFocusRequest(false);
        expect(document.activeElement).toBe(view);
        expect(view.send).not.toHaveBeenCalled();

        view.READIUM2.DOMisReady = true;
        keyboardFocusRequest(true);
        expect(view.send).toHaveBeenCalledWith(R2_EVENT_FOCUS_READING_LOC);
        view.remove();
        skip.focus();
        keyboardFocusRequest(false);
        expect(document.activeElement).toBe(skip);
    } finally {
        if (originalWindow) {
            Object.defineProperty(globalThis, "window", originalWindow);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
        window.close();
    }
});
