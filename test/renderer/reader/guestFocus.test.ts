import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import { EventEmitter } from "node:events";
import { trackPublicationFocus } from "readium-desktop/renderer/reader/guestFocus";

test("a background reader waits for native focus and rechecks the active target on return", () => {
    const { window } = new JSDOM("<main><webview tabindex='0'></webview></main><button>Zen mode</button>");
    const { document } = window;
    const viewport = document.querySelector("main");
    const guest = document.querySelector<HTMLElement>("webview");
    const button = document.querySelector("button");
    const windowEvents = new EventEmitter();
    guest.focus();
    const focused = jest.spyOn(document, "hasFocus").mockReturnValue(false);
    const stop = trackPublicationFocus(viewport, windowEvents);
    try {
        expect(document.activeElement).toBe(guest);
        expect(viewport.hasAttribute("data-publication-focus")).toBe(false);
        windowEvents.emit("window-focus");
        expect(viewport.hasAttribute("data-publication-focus")).toBe(true);

        // Playwright may still report DOM focus and deliver focus events after native blur.
        windowEvents.emit("window-blur");
        focused.mockReturnValue(true);
        button.focus();
        guest.focus();
        expect(document.activeElement).toBe(guest);
        expect(viewport.hasAttribute("data-publication-focus")).toBe(false);
        windowEvents.emit("window-focus");
        expect(viewport.hasAttribute("data-publication-focus")).toBe(true);

        windowEvents.emit("window-blur");
        button.focus();
        windowEvents.emit("window-focus");
        expect(document.activeElement).toBe(button);
        expect(viewport.hasAttribute("data-publication-focus")).toBe(false);
    } finally {
        stop();
        window.close();
    }
});

test("the host distinguishes entering a guest from leaving the window, including after a chapter swap", () => {
    const { window } = new JSDOM("<main><webview></webview></main><button>Next</button><webview></webview>");
    const { document } = window;
    const viewport = document.querySelector("main");
    const [guest, outside] = Array.from(document.querySelectorAll("webview"));
    const active = jest.spyOn(document, "activeElement", "get");
    const focused = jest.spyOn(document, "hasFocus").mockReturnValue(true);
    const windowEvents = new EventEmitter();
    const stop = trackPublicationFocus(viewport, windowEvents);
    try {
        focused.mockReturnValue(false);
        active.mockReturnValue(guest);
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-publication-focus")).toBe(true);

        windowEvents.emit("window-blur");
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-publication-focus")).toBe(false);
        windowEvents.emit("window-focus");
        expect(viewport.hasAttribute("data-publication-focus")).toBe(true);

        const button = document.querySelector("button");
        active.mockReturnValue(button);
        button.dispatchEvent(new window.FocusEvent("focus"));
        expect(viewport.hasAttribute("data-publication-focus")).toBe(false);
        active.mockReturnValue(outside);
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-publication-focus")).toBe(false);

        const replacement = document.createElement("webview");
        guest.replaceWith(replacement);
        active.mockReturnValue(replacement);
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-publication-focus")).toBe(true);
        stop();
        expect(windowEvents.listenerCount("window-focus")).toBe(0);
        expect(windowEvents.listenerCount("window-blur")).toBe(0);
        window.dispatchEvent(new window.FocusEvent("focus"));
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-publication-focus")).toBe(false);
    } finally {
        window.close();
    }
});
