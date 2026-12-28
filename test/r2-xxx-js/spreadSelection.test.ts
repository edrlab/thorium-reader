import { beforeEach, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";

import { R2_EVENT_READING_LOCATION, R2_EVENT_READING_LOCATION_CLEAR_SELECTION } from "@r2-navigator-js/electron/common/events";
import { selectionGeneration } from "@r2-navigator-js/electron/renderer/webview/selection";
import type { IReadiumElectronWebview } from "@r2-navigator-js/electron/renderer/webview/state";
import { minimizeLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() } }));

// The navigator captures the current window when its module loads.
beforeEach(() => { jest.resetModules(); });

test("a scroll preserves the generation but reselecting the same text creates a new one even within one clock tick", () => {
    const { window } = new JSDOM("<p>Alpha</p>");
    const now = jest.spyOn(performance, "now");
    try {
        const selection = window.getSelection();
        const text = window.document.querySelector("p").firstChild;
        selection.collapse(text, 0);
        expect(selectionGeneration(selection)).toBeUndefined();
        selection.extend(text, 5);
        now.mockReturnValue(10);
        const first = selectionGeneration(selection);
        expect(first.time).toBe(performance.timeOrigin + 10);
        now.mockReturnValue(20);
        expect(selectionGeneration(selection)).toBe(first);
        selection.collapse(text, 0);
        selection.extend(text, 5);
        const second = selectionGeneration(selection);
        expect(second.time).toBe(performance.timeOrigin + 20);
        selection.collapse(text, 0);
        selection.extend(text, 5);
        expect(selectionGeneration(selection).id).not.toBe(second.id);
    } finally {
        now.mockRestore();
        window.close();
    }
});

test("shortening a quotation preserves the generation used to reject stale cleanup of the same text", async () => {
    const view = { READIUM2: { link: { Href: "chapter.xhtml" }, DOMisReady: true } };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
        configurable: true, value: { READIUM2: { getActiveWebViews: () => [view] } },
    });
    try {
        const { getCurrentReadingLocation, getReadingSelectionGeneration, locationHandleIpcMessage } =
            await import("@r2-navigator-js/electron/renderer/location");
        const publish = (generation: string) => {
            const payload = {
                locations: {}, selectionGeneration: generation,
                selectionInfo: { cleanText: "a".repeat(300), rangeInfo: { startOffset: 0, endOffset: 300 } },
            };
            locationHandleIpcMessage(R2_EVENT_READING_LOCATION, [payload], view as unknown as IReadiumElectronWebview);
            return minimizeLocatorExtended(getCurrentReadingLocation());
        };
        const original = publish("first");
        const replacement = publish("second");
        expect(original.selectionInfo.cleanText).toHaveLength(200);
        expect(getReadingSelectionGeneration(original.selectionInfo)).toBe("first");
        expect(getReadingSelectionGeneration(replacement.selectionInfo)).toBe("second");
        expect(original).not.toHaveProperty("selectionGeneration");
        expect(getReadingSelectionGeneration(structuredClone(original.selectionInfo))).toBeUndefined();

        const guest = view as unknown as IReadiumElectronWebview;
        locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [{ selectionGeneration: "first" }], guest);
        expect(getCurrentReadingLocation().selectionInfo?.rangeInfo).toBe(replacement.selectionInfo.rangeInfo);
        locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [{ selectionGeneration: "second" }], guest);
        expect(getCurrentReadingLocation().selectionInfo).toBeUndefined();
    } finally {
        if (originalWindow) {
            Object.defineProperty(globalThis, "window", originalWindow);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    }
});

test("a late location can only be ignored while the same spread still owns the selection", async () => {
    const left = { READIUM2: { link: { Href: "left.xhtml" }, DOMisReady: true } };
    const right = { READIUM2: { link: { Href: "right.xhtml" }, DOMisReady: true } };
    const toolbar = { id: "annotationButton" };
    const document = { activeElement: left as typeof left | typeof toolbar };
    const READIUM2 = { getActiveWebViews: () => [left, right] };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: { document, READIUM2 } });
    try {
        const { getCurrentReadingLocation, locationHandleIpcMessage, setReadingLocationSaver } =
            await import("@r2-navigator-js/electron/renderer/location");
        const save = jest.fn();
        setReadingLocationSaver(save);
        const publish = (view: typeof left, text?: string, isFixedLayout = true, time?: number) => {
            const payload = {
                selectionTime: text ? time : undefined, locationTime: text ? undefined : time,
                docInfo: { isFixedLayout }, locations: {}, userInteract: true,
                selectionInfo: text ? { cleanText: text } : undefined,
            };
            locationHandleIpcMessage(R2_EVENT_READING_LOCATION, [payload], view as unknown as IReadiumElectronWebview);
            return getCurrentReadingLocation();
        };

        const alpha = publish(left, "Alpha");
        expect(publish(right)).toBe(alpha);
        expect(save).toHaveBeenCalledTimes(1);
        expect(publish(left).selectionInfo).toBeUndefined();

        publish(left, "Alpha");
        document.activeElement = right;
        expect(publish(right).locator.href).toBe("right.xhtml");
        const bravo = publish(right, "Bravo");
        expect(publish(left)).toBe(bravo);
        locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [], right as unknown as IReadiumElectronWebview);
        expect(publish(left).locator.href).toBe("left.xhtml");

        // A selection can arrive after focus has moved from the book to the annotation toolbar.
        const current = publish(right, "Bravo", true, 20);
        expect(current).not.toHaveProperty("selectionTime");
        locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [], left as unknown as IReadiumElectronWebview);
        expect(current.selectionInfo?.cleanText).toBe("Bravo");
        expect(publish(left, "Alpha", true, 10)).toBe(current);
        document.activeElement = toolbar;
        expect(publish(left, "Alpha", true, 20)).toBe(current);
        expect(publish(left, "New", true, 30).selectionInfo.cleanText).toBe("New");
        document.activeElement = right;
        expect(publish(right, "Bravo", true, 20).selectionInfo.cleanText).toBe("Bravo");
        expect(publish(left, "Legacy").selectionInfo.cleanText).toBe("Legacy");

        // Empty reports can arrive after focus has moved to the toolbar too.
        const selected = publish(right, "Bravo", true, 40);
        document.activeElement = toolbar;
        expect(publish(left, undefined, true, 35)).toBe(selected);
        expect(publish(left, undefined, true, 40)).toBe(selected);
        expect(publish(left, undefined, true, 41).selectionInfo).toBeUndefined();
        publish(right, "Bravo", true, 50);
        document.activeElement = left;
        expect(publish(left, undefined, true, 49).selectionInfo).toBeUndefined();
        document.activeElement = right;

        // A guest can be reused for a different spine item while it still has focus.
        publish(right, "Bravo");
        right.READIUM2.DOMisReady = false;
        expect(publish(left).selectionInfo).toBeUndefined();
        right.READIUM2.DOMisReady = true;
        publish(right, "Bravo");
        right.READIUM2.link = { Href: "next.xhtml" };
        expect(publish(left).selectionInfo).toBeUndefined();
        publish(right, "Next");
        left.READIUM2.link = { Href: "another.xhtml" };
        expect(publish(left).locator.href).toBe("another.xhtml");

        publish(right, "Next");
        expect(publish(left, "Another").selectionInfo.cleanText).toBe("Another");
        document.activeElement = left;
        expect(publish(right, undefined, false).selectionInfo).toBeUndefined();
    } finally {
        if (originalWindow) {
            Object.defineProperty(globalThis, "window", originalWindow);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    }
});
