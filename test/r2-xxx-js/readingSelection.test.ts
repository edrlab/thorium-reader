import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";

import {
    R2_EVENT_READING_LOCATION, R2_EVENT_READING_LOCATION_CLEAR_SELECTION,
} from "@r2-navigator-js/electron/common/events";
import { type IHighlightDefinition, shouldClearHighlightSelection } from "@r2-navigator-js/electron/common/highlight";
import type { ISelectionInfo } from "@r2-navigator-js/electron/common/selection";
import { selectionGeneration } from "@r2-navigator-js/electron/renderer/webview/selection";
import type { IReadiumElectronWebview } from "@r2-navigator-js/electron/renderer/webview/state";
import { minimizeLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() } }));

test("reselecting the same passage before selectionchange, including in another document, gets a fresh identity", () => {
    const first = new JSDOM("<p>Preface</p>");
    const second = new JSDOM("<p>Preface</p>");
    try {
        const select = (dom: JSDOM) => {
            const text = dom.window.document.querySelector("p").firstChild;
            const selection = dom.window.getSelection();
            selection.collapse(text, 0);
            expect(selectionGeneration(selection)).toBeUndefined();
            selection.extend(text, 7);
            return selection;
        };
        const firstSelection = select(first);
        const original = selectionGeneration(firstSelection);
        expect(original.id).toBeTruthy();
        expect(Number.isFinite(original.time)).toBe(true);
        expect(selectionGeneration(firstSelection)).toBe(original);
        const replacement = selectionGeneration(select(first));
        expect(replacement).toBeTruthy();
        expect(replacement.id).not.toBe(original.id);
        expect(replacement.time).toBeGreaterThanOrEqual(original.time);
        const other = selectionGeneration(select(second));
        expect(other).toBeTruthy();
        expect(other.id).not.toBe(replacement.id);
        expect(selectionGeneration(firstSelection)).toBe(replacement);
    } finally {
        first.window.close();
        second.window.close();
    }
});

test("only a single saved highlight of the live range clears a selection, even with repeated or truncated text", () => {
    const text = "repeated word ".repeat(20);
    const live: ISelectionInfo = {
        rangeInfo: {
            startContainerElementCssSelector: "#p", startContainerChildTextNodeIndex: 0, startOffset: 3,
            endContainerElementCssSelector: "#p", endContainerChildTextNodeIndex: 0, endOffset: 3 + text.length,
            startContainerElementXPath: undefined, endContainerElementXPath: undefined, cfi: undefined,
        },
        cleanBefore: "", cleanAfter: "", rawBefore: "", rawAfter: "",
        cleanText: text, rawText: text, textFragment: undefined,
    };
    const saved: IHighlightDefinition = { color: undefined, group: "annotation", selectionGeneration: "original", selectionInfo: {
        ...live, rangeInfo: { ...live.rangeInfo }, cleanText: text.slice(0, 100), rawText: text.slice(0, 100),
    } };
    expect(shouldClearHighlightSelection([saved], live, "original")).toBe(true);
    expect(shouldClearHighlightSelection([saved], live, "replacement")).toBe(false);
    expect(shouldClearHighlightSelection([saved], undefined, "original")).toBe(false);
    expect(shouldClearHighlightSelection([saved, saved], live, "original")).toBe(false);
    expect(shouldClearHighlightSelection([{ ...saved, selectionInfo: undefined }], live, "original")).toBe(false);
    const legacy: IHighlightDefinition = { ...saved, selectionGeneration: undefined };
    expect(shouldClearHighlightSelection([legacy], live, "replacement")).toBe(false);
    expect(shouldClearHighlightSelection([legacy], live)).toBe(false);
    expect(shouldClearHighlightSelection([{ ...legacy, group: "bookmark" }], live)).toBe(true);
    for (const change of [{ startOffset: 4 }, { endOffset: 3 + text.length - 1 }, { startContainerChildTextNodeIndex: 1 },
        { startContainerElementCssSelector: "#next", endContainerElementCssSelector: "#next" }]) {
        const next = { ...live, rangeInfo: { ...live.rangeInfo, ...change } };
        expect(shouldClearHighlightSelection([{ ...saved, selectionInfo: live }], next, "original")).toBe(false);
    }
});

test("annotation candidates must match a live selection in the active document, even when guests are reused", async () => {
    const spine = [{ Href: "first.xhtml" }, { Href: "next.xhtml" }];
    const first = {
        READIUM2: { link: spine[0], DOMisReady: true },
        style: {}, src: "httpsr2://book/first.xhtml", setAttribute: jest.fn<(name: string, value: string) => void>(),
    };
    const second = { READIUM2: { link: spine[1], DOMisReady: true }, src: "httpsr2://book/next.xhtml" };
    let active = [first, second];
    const READIUM2 = {
        publication: { Spine: spine }, publicationURL: "httpsr2://idbook/xhttps/ip127.0.0.1/p8000/manifest.json",
        getActiveWebViews: () => active, getFirstOrSecondWebView: () => active[0],
        getFirstWebView: () => active[0], getSecondWebView: () => active[1], destroySecondWebView: jest.fn(),
    };
    const toolbar = { id: "annotationButton" };
    const document = {
        activeElement: first as typeof second | typeof toolbar,
        documentElement: { style: { setProperty: jest.fn() } },
    };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: { READIUM2, document } });
    try {
        const { currentReadingSelectionGeneration, getCurrentReadingLocation, isCurrentReadingSelection, locationHandleIpcMessage, navPreviousOrNext, setReadingLocationSaver } =
            await import("@r2-navigator-js/electron/renderer/location");
        const cleared = jest.fn();
        const save = jest.fn();
        setReadingLocationSaver(save, cleared);
        const publish = (view: typeof second, locEventID: number, startOffset = 0,
            path = new URL(view.src).pathname, selectionTime = locEventID) => {
            const rangeInfo = {
                startContainerElementCssSelector: "#p", startContainerChildTextNodeIndex: 0, startOffset,
                endContainerElementCssSelector: "#p", endContainerChildTextNodeIndex: 0, endOffset: 250,
            };
            const payload = {
                href: "", locations: {}, docInfo: { isFixedLayout: active.length === 2 }, locEventID, selectionIsNew: true,
                selectionGeneration: path + ":" + locEventID, selectionTime, keyboardSelection: true,
                selectionInfo: { cleanText: "a".repeat(250), rangeInfo },
            };
            locationHandleIpcMessage(R2_EVENT_READING_LOCATION, [payload, path], view as unknown as IReadiumElectronWebview);
            return minimizeLocatorExtended(getCurrentReadingLocation());
        };
        const initial = publish(first, 1);
        expect(initial.selectionInfo.cleanText).toHaveLength(200);
        expect(isCurrentReadingSelection(initial)).toBe(true);
        expect(currentReadingSelectionGeneration(initial)).toBe("/first.xhtml:1");
        expect(getCurrentReadingLocation()).not.toHaveProperty("selectionGeneration");
        expect(getCurrentReadingLocation()).not.toHaveProperty("selectionTime");
        locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [], second as unknown as IReadiumElectronWebview);
        expect(isCurrentReadingSelection(initial)).toBe(true);
        expect(cleared).not.toHaveBeenCalled();
        locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [], first as unknown as IReadiumElectronWebview);
        expect(cleared).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledTimes(1);
        expect(getCurrentReadingLocation().selectionInfo).toBeUndefined();
        expect(initial.selectionInfo).toBeDefined();
        expect(isCurrentReadingSelection(initial)).toBe(false);
        expect(currentReadingSelectionGeneration(initial)).toBeUndefined();

        const reportOtherPage = () => locationHandleIpcMessage(R2_EVENT_READING_LOCATION, [
            { href: "", locations: {}, docInfo: { isFixedLayout: true }, locEventID: 1, userInteract: true },
        ], second as unknown as IReadiumElectronWebview);
        // Each page has a separate event counter. A late selection can have the higher ID.
        publish(first, 2);
        publish(second, 99, 0, undefined, 1);
        expect(getCurrentReadingLocation().locator.href).toBe("first.xhtml");
        document.activeElement = second;
        const right = publish(second, 1, 0, undefined, 3);
        publish(first, 2);
        expect(currentReadingSelectionGeneration(right)).toBe("/next.xhtml:1");
        document.activeElement = toolbar;
        publish(first, 3);
        expect(currentReadingSelectionGeneration(right)).toBe("/next.xhtml:1");
        // Newer selections and real focus changes must still take precedence.
        expect(publish(first, 4).locator.href).toBe("first.xhtml");
        document.activeElement = first;
        const selected = publish(first, 2);
        reportOtherPage();
        expect(currentReadingSelectionGeneration(selected)).toBe("/first.xhtml:2");
        document.activeElement = second;
        reportOtherPage();
        expect(getCurrentReadingLocation().locator.href).toBe("next.xhtml");
        expect(isCurrentReadingSelection(selected)).toBe(false);

        document.activeElement = first;
        publish(first, 3);
        first.READIUM2.DOMisReady = false;
        reportOtherPage();
        expect(getCurrentReadingLocation().locator.href).toBe("next.xhtml");
        first.READIUM2.DOMisReady = true;

        const cached = publish(first, 2);
        const newer = publish(first, 3);
        expect(isCurrentReadingSelection(cached)).toBe(false);
        const changed = publish(first, 3, 5);
        expect(isCurrentReadingSelection(newer)).toBe(false);
        expect(isCurrentReadingSelection(changed)).toBe(true);

        active = [first];
        const loading = new Promise<void>((resolve) => {
            first.setAttribute.mockImplementation((name: string, value: string) => {
                if (name === "src") {
                    first.src = value;
                    resolve();
                }
            });
        });
        expect(navPreviousOrNext(false, true)).toBe(spine[1]);
        expect(first.READIUM2.link).toBe(spine[0]);
        expect(isCurrentReadingSelection(changed)).toBe(false);
        expect(isCurrentReadingSelection(publish(first, 4))).toBe(false);
        await loading;
        expect(first.READIUM2.link).toBe(spine[1]);
        expect(first.READIUM2.DOMisReady).toBe(false);
        const late = publish(first, 5);
        first.READIUM2.DOMisReady = true;
        expect(isCurrentReadingSelection(late)).toBe(false);
        expect(publish(first, 6, 0, "/first.xhtml").selectionInfo).toBeUndefined();
        const next = publish(first, 1);
        expect(isCurrentReadingSelection(initial)).toBe(false);
        expect(currentReadingSelectionGeneration(initial)).toBeUndefined();
        expect(currentReadingSelectionGeneration(next)).toBe(new URL(first.src).pathname + ":1");
        expect(isCurrentReadingSelection(next)).toBe(true);
        active = [second];
        expect(isCurrentReadingSelection(next)).toBe(false);
        first.READIUM2 = undefined;
        expect(isCurrentReadingSelection(next)).toBe(false);
        expect(isCurrentReadingSelection(publish(first, 6))).toBe(false);
    } finally {
        if (originalWindow) {
            Object.defineProperty(globalThis, "window", originalWindow);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    }
});
