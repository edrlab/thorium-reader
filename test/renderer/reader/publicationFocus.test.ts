import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import { focusAfterNavigation } from "readium-desktop/renderer/reader/publicationFocus";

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
