import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";

import {
    R2_EVENT_CLEAR_SELECTION_IF_CURRENT, R2_EVENT_READING_LOCATION, R2_EVENT_READING_LOCATION_CLEAR_SELECTION,
} from "@r2-navigator-js/electron/common/events";
import type { ISelectionInfo } from "@r2-navigator-js/electron/common/selection";
import { matchesReadingSelection, selectionDocumentId, selectionGeneration } from "@r2-navigator-js/electron/renderer/webview/selection";
import type { IReadiumElectronWebview } from "@r2-navigator-js/electron/renderer/webview/state";
import { locatorInitialState, minimizeLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";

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

test("only conditional cleanup can consume an annotation selection, even with repeated or truncated text", () => {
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
    const saved = minimizeLocatorExtended({ ...locatorInitialState, selectionInfo: live });
    expect(saved.selectionInfo.cleanText).toHaveLength(200);
    const dom = new JSDOM(`<p id="p">abc${text}</p>`);
    try {
        const selection = dom.window.getSelection();
        const node = dom.window.document.querySelector("p").firstChild;
        selection.setBaseAndExtent(node, 3, node, 3 + text.length);
        const expected = {
            documentInstanceId: selectionDocumentId, selectionGeneration: selectionGeneration(selection).id,
            rangeInfo: saved.selectionInfo.rangeInfo,
        };
        expect(matchesReadingSelection(expected, selection, live)).toBe(true);
        expect(matchesReadingSelection({ ...expected, documentInstanceId: "previous load" }, selection, live)).toBe(false);
        expect(matchesReadingSelection({ ...expected, selectionGeneration: undefined }, selection, live)).toBe(false);
        expect(matchesReadingSelection(expected, selection, undefined)).toBe(false);
        for (const change of [{ startOffset: 4 }, { endOffset: 3 + text.length - 1 }, { startContainerChildTextNodeIndex: 1 },
            { startContainerElementCssSelector: "#next", endContainerElementCssSelector: "#next" }]) {
            const next = { ...live, rangeInfo: { ...live.rangeInfo, ...change } };
            expect(matchesReadingSelection(expected, selection, next)).toBe(false);
        }
        selection.collapse(node, 3);
        selection.extend(node, 3 + text.length);
        expect(matchesReadingSelection(expected, selection, live)).toBe(false);
    } finally {
        dom.window.close();
    }
});

test("annotation candidates must match a live selection in the active document, even when guests are reused", async () => {
    const spine = [{ Href: "first.xhtml" }, { Href: "next.xhtml" }];
    const first = {
        getWebContentsId: () => 11, send: jest.fn(),
        READIUM2: { link: spine[0], DOMisReady: true },
        style: {}, src: "httpsr2://book/first.xhtml", setAttribute: jest.fn<(name: string, value: string) => void>(),
    };
    const second = { READIUM2: { link: spine[1], DOMisReady: true }, src: "httpsr2://book/next.xhtml", getWebContentsId: () => 12, send: jest.fn() };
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
        const { captureReadingSelection, clearReadingSelectionIfCurrent, getCurrentReadingLocation, isCurrentReadingSelection, locationHandleIpcMessage, navPreviousOrNext, setReadingLocationSaver } =
            await import("@r2-navigator-js/electron/renderer/location");
        const save = jest.fn();
        setReadingLocationSaver(save);
        const publish = (view: typeof second, locEventID: number, startOffset = 0,
            path = new URL(view.src).pathname, selectionTime = locEventID, documentInstanceId = "load1") => {
            const rangeInfo = {
                startContainerElementCssSelector: "#p", startContainerChildTextNodeIndex: 0, startOffset,
                endContainerElementCssSelector: "#p", endContainerChildTextNodeIndex: 0, endOffset: 250,
            };
            const payload = {
                href: "", locations: {}, docInfo: { isFixedLayout: active.length === 2 }, locEventID, selectionIsNew: true,
                documentInstanceId, selectionGeneration: path + ":" + locEventID, selectionTime,
                selectionInfo: { cleanText: "a".repeat(250), rangeInfo },
            };
            locationHandleIpcMessage(R2_EVENT_READING_LOCATION, [payload, path], view as unknown as IReadiumElectronWebview);
            return minimizeLocatorExtended(getCurrentReadingLocation());
        };
        const initial = publish(first, 1);
        expect(initial.selectionInfo.cleanText).toHaveLength(200);
        expect(isCurrentReadingSelection(initial)).toBe(true);
        const snapshot = captureReadingSelection(initial);
        expect(snapshot.selectionGeneration).toBe("/first.xhtml:1");
        expect(snapshot.rangeInfo).not.toBe(initial.selectionInfo.rangeInfo);
        await clearReadingSelectionIfCurrent(snapshot);
        expect(first.send).toHaveBeenCalledWith(R2_EVENT_CLEAR_SELECTION_IF_CURRENT, {
            documentInstanceId: "load1", selectionGeneration: "/first.xhtml:1", rangeInfo: initial.selectionInfo.rangeInfo,
        });
        expect(second.send).not.toHaveBeenCalled();
        expect(getCurrentReadingLocation()).not.toHaveProperty("documentInstanceId");
        expect(getCurrentReadingLocation()).not.toHaveProperty("selectionGeneration");
        expect(getCurrentReadingLocation()).not.toHaveProperty("selectionTime");
        locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [], second as unknown as IReadiumElectronWebview);
        expect(isCurrentReadingSelection(initial)).toBe(true);
        locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [], first as unknown as IReadiumElectronWebview);
        expect(save).toHaveBeenCalledTimes(1);
        expect(getCurrentReadingLocation().selectionInfo).toBeUndefined();
        expect(initial.selectionInfo).toBeDefined();
        expect(isCurrentReadingSelection(initial)).toBe(false);
        expect(captureReadingSelection(initial)).toBeUndefined();
        const reloaded = publish(first, 1, 0, undefined, 1, "reload");
        await clearReadingSelectionIfCurrent(snapshot);
        expect(first.send).toHaveBeenCalledTimes(1);

        // A guest can clear the DOM before the next selection, yet notify the host
        // after that selection has already replaced it at the very same offsets.
        const reportClear = (documentInstanceId: string, selectionGeneration: string) =>
            locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [{ documentInstanceId, selectionGeneration }],
                first as unknown as IReadiumElectronWebview);
        reportClear(snapshot.documentInstanceId, snapshot.selectionGeneration);
        expect(isCurrentReadingSelection(reloaded)).toBe(true);
        const replacement = publish(first, 2, 0, undefined, 2, "reload");
        reportClear("reload", "/first.xhtml:1");
        expect(isCurrentReadingSelection(replacement)).toBe(true);
        first.READIUM2.link = spine[1];
        reportClear("reload", "/first.xhtml:2");
        first.READIUM2.link = spine[0];
        expect(isCurrentReadingSelection(replacement)).toBe(true);
        reportClear("reload", "/first.xhtml:2");
        expect(getCurrentReadingLocation().selectionInfo).toBeUndefined();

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
        expect(captureReadingSelection(right)?.selectionGeneration).toBe("/next.xhtml:1");
        await clearReadingSelectionIfCurrent(snapshot);
        expect(second.send).not.toHaveBeenCalled();
        document.activeElement = toolbar;
        publish(first, 3);
        expect(captureReadingSelection(right)?.selectionGeneration).toBe("/next.xhtml:1");
        // Newer selections and real focus changes must still take precedence.
        expect(publish(first, 4).locator.href).toBe("first.xhtml");
        document.activeElement = first;
        const selected = publish(first, 2);
        reportOtherPage();
        expect(captureReadingSelection(selected)?.selectionGeneration).toBe("/first.xhtml:2");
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
        expect(captureReadingSelection(initial)).toBeUndefined();
        expect(captureReadingSelection(next)?.selectionGeneration).toBe(new URL(first.src).pathname + ":1");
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
