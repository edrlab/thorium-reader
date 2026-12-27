import { expect, jest, test } from "@jest/globals";

import { R2_EVENT_READING_LOCATION, R2_EVENT_READING_LOCATION_CLEAR_SELECTION } from "@r2-navigator-js/electron/common/events";
import type { IReadiumElectronWebview } from "@r2-navigator-js/electron/renderer/webview/state";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() } }));

test("a late empty location can only be ignored while the same spread still owns the focused selection", async () => {
    const left = { READIUM2: { link: { Href: "left.xhtml" }, DOMisReady: true } };
    const right = { READIUM2: { link: { Href: "right.xhtml" }, DOMisReady: true } };
    const document = { activeElement: left };
    const READIUM2 = { getActiveWebViews: () => [left, right] };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: { document, READIUM2 } });
    try {
        const { getCurrentReadingLocation, locationHandleIpcMessage, setReadingLocationSaver } =
            await import("@r2-navigator-js/electron/renderer/location");
        const save = jest.fn();
        setReadingLocationSaver(save);
        const publish = (view: typeof left, text?: string, isFixedLayout = true) => {
            const payload = {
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
