import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import { focusAfterNavigation, restoreFocusAfterAnnotation } from "readium-desktop/renderer/reader/publicationFocus";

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
