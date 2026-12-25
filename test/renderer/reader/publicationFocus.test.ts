import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import { canSwitchNotePanels, focusAfterNavigation, restoreFocusAfterAnnotation, trackPublicationFocus } from "readium-desktop/renderer/reader/publicationFocus";

test("note shortcuts switch open navigation sections but stay out of editors and nested confirmations", () => {
    const { window } = new JSDOM(`<div role="dialog" data-reader-menu>
        <button>Contents</button><textarea></textarea><div role="alertdialog"><button>Delete</button></div>
        </div><div role="dialog"><button>Settings</button></div>`);
    try {
        const doc = window.document;
        const [contents, remove, settings] = Array.from(doc.querySelectorAll("button"));
        contents.focus();
        expect(canSwitchNotePanels(doc)).toBe(true);
        for (const control of [remove, settings, doc.querySelector("textarea")]) {
            control.focus();
            expect(canSwitchNotePanels(doc)).toBeFalsy();
        }
    } finally {
        window.close();
    }
});

test("a gap between modifier and letter belongs only to the open reader menu", () => {
    const { window } = new JSDOM(`
        <div data-toast-region><div role="alertdialog">Saved</div></div>
        <section role="dialog" data-reader-menu><div role="tabpanel" tabindex="-1"></div></section>`);
    const doc = window.document;
    jest.useFakeTimers();
    try {
        const panel = doc.querySelector<HTMLElement>("[role=tabpanel]");
        const restore = jest.fn();
        jest.spyOn(doc, "hasFocus").mockReturnValue(true);
        restoreFocusAfterAnnotation(doc, restore);
        panel.focus();
        panel.blur();
        expect(doc.activeElement).toBe(doc.body);
        expect(canSwitchNotePanels(doc)).toBe(true);
        jest.advanceTimersByTime(200);
        expect(restore).not.toHaveBeenCalled();
        for (const role of ["alertdialog", "dialog", "listbox"]) {
            const overlay = doc.createElement("div");
            overlay.setAttribute("role", role);
            doc.body.appendChild(overlay);
            expect(canSwitchNotePanels(doc)).toBe(false);
            overlay.remove();
        }
        panel.parentElement.setAttribute("aria-hidden", "true");
        expect(canSwitchNotePanels(doc)).toBe(false);
        panel.parentElement.remove();
        expect(canSwitchNotePanels(doc)).toBe(false);
    } finally {
        jest.useRealTimers();
        window.close();
    }
});

test("delayed chapter focus survives dialog dismissal but leaves a newly focused toolbar control alone", () => {
    const { window } = new JSDOM(`
        <button>Chapter</button>
        <button data-reader-navigation-trigger aria-expanded="false">Navigation</button>
        <button>Zen</button>
        <main><webview tabindex="0"></webview></main>
    `);
    const { document } = window;
    const [chapter, navigation, zen] = Array.from(document.querySelectorAll("button"));
    const viewport = document.querySelector("main");
    const focus = jest.fn<() => void>();
    jest.useFakeTimers();
    try {
        chapter.focus();
        focusAfterNavigation(viewport, focus);
        chapter.remove();
        navigation.focus();
        jest.runOnlyPendingTimers();
        expect(focus).toHaveBeenCalledTimes(1);

        focusAfterNavigation(viewport, focus);
        zen.focus();
        jest.runOnlyPendingTimers();
        expect(focus).toHaveBeenCalledTimes(1);

        focusAfterNavigation(viewport, focus);
        viewport.remove();
        jest.runOnlyPendingTimers();
        expect(focus).toHaveBeenCalledTimes(1);
    } finally {
        jest.useRealTimers();
        window.close();
    }
});

test("chapter shortcuts preserve a loading guest or a newer toolbar choice and recover lost focus", () => {
    const { window } = new JSDOM(`
        <main><webview tabindex="0"></webview></main>
        <button data-reader-navigation-trigger aria-expanded="false">Navigation</button>
    `);
    const { document } = window;
    const viewport = document.querySelector("main");
    const guest = viewport.querySelector<HTMLElement>("webview");
    const focus = jest.fn<() => void>();
    jest.useFakeTimers();
    try {
        guest.focus();
        focusAfterNavigation(viewport, focus, "spine");
        jest.runOnlyPendingTimers();
        expect(focus).not.toHaveBeenCalled();

        focusAfterNavigation(viewport, focus, "spine");
        document.querySelector("button").focus();
        jest.runOnlyPendingTimers();
        expect(focus).not.toHaveBeenCalled();

        guest.focus();
        focusAfterNavigation(viewport, focus, "spine");
        const replacement = document.createElement("webview");
        replacement.tabIndex = 0;
        guest.replaceWith(replacement);
        replacement.focus();
        jest.runOnlyPendingTimers();
        expect(focus).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(replacement);

        focusAfterNavigation(viewport, focus, "spine");
        replacement.remove();
        jest.runOnlyPendingTimers();
        expect(focus).toHaveBeenCalledTimes(1);
    } finally {
        jest.useRealTimers();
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

test("annotation dismissal restores stranded focus without interrupting a new selection or reopening", () => {
    const { window } = new JSDOM('<input type="checkbox" id="annotationButton"><webview tabindex="0"></webview><button>Find</button>');
    const { document } = window;
    const request = jest.fn();
    const trigger = document.querySelector("input");
    const focused = jest.spyOn(document, "hasFocus").mockReturnValue(true);
    jest.useFakeTimers();
    try {
        restoreFocusAfterAnnotation(document, request);
        jest.advanceTimersByTime(200);
        expect(request).toHaveBeenCalledWith(true);
        trigger.focus();
        restoreFocusAfterAnnotation(document, request);
        jest.advanceTimersByTime(200);
        expect(request).toHaveBeenCalledTimes(2);
        request.mockClear();
        for (const target of [document.querySelector<HTMLElement>("webview"), document.querySelector("button"), trigger]) {
            restoreFocusAfterAnnotation(document, request);
            trigger.checked = target === trigger;
            target.focus();
            expect(document.activeElement).toBe(target);
            jest.advanceTimersByTime(200);
        }
        trigger.checked = false;
        focused.mockReturnValue(false);
        restoreFocusAfterAnnotation(document, request);
        jest.advanceTimersByTime(200);
        expect(request).not.toHaveBeenCalled();
    } finally {
        jest.useRealTimers();
        window.close();
    }
});
