import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import { trackPublicationFocus } from "readium-desktop/renderer/reader/guestFocus";

test("the host distinguishes entering a guest from leaving the window, including after a chapter swap", () => {
    const { window } = new JSDOM("<main><webview></webview></main><button>Next</button><webview></webview>");
    const { document } = window;
    const viewport = document.querySelector("main");
    const [guest, outside] = Array.from(document.querySelectorAll("webview"));
    const active = jest.spyOn(document, "activeElement", "get");
    const focused = jest.spyOn(document, "hasFocus").mockReturnValue(true);
    const stop = trackPublicationFocus(viewport);
    try {
        // Electron can transfer focus into the guest with just a host window blur.
        active.mockReturnValue(guest);
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-webview-focus")).toBe(true);

        focused.mockReturnValue(false);
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-webview-focus")).toBe(false);
        focused.mockReturnValue(true);
        window.dispatchEvent(new window.FocusEvent("focus"));
        expect(viewport.hasAttribute("data-webview-focus")).toBe(true);

        const button = document.querySelector("button");
        active.mockReturnValue(button);
        button.dispatchEvent(new window.FocusEvent("focus"));
        expect(viewport.hasAttribute("data-webview-focus")).toBe(false);
        active.mockReturnValue(outside);
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-webview-focus")).toBe(false);

        const replacement = document.createElement("webview");
        guest.replaceWith(replacement);
        active.mockReturnValue(replacement);
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-webview-focus")).toBe(true);
        stop();
        window.dispatchEvent(new window.FocusEvent("focus"));
        window.dispatchEvent(new window.FocusEvent("blur"));
        expect(viewport.hasAttribute("data-webview-focus")).toBe(false);
    } finally {
        window.close();
    }
});
