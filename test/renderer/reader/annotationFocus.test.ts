import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import { restoreFocusAfterAnnotation } from "readium-desktop/renderer/reader/annotationFocus";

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
        const cancelPreviousRestore = restoreFocusAfterAnnotation(document, request);
        jest.advanceTimersByTime(100);
        cancelPreviousRestore(); // A second draft opened and closed before the first timer fired.
        restoreFocusAfterAnnotation(document, request);
        jest.advanceTimersByTime(100);
        expect(request).not.toHaveBeenCalled();
        jest.advanceTimersByTime(100);
        expect(request).toHaveBeenCalledTimes(1);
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
