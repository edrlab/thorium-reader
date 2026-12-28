import { expect, jest, test } from "@jest/globals";
import { R2_EVENT_READING_LOCATION, R2_EVENT_READING_LOCATION_CLEAR_SELECTION } from "@r2-navigator-js/electron/common/events";
import type { IReadiumElectronWebview } from "@r2-navigator-js/electron/renderer/webview/state";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() } }));

test("a reused webview rejects late selections even when the new chapter reuses the event ID and offsets", async () => {
    const guest = {
        READIUM2: { link: { Href: "first.xhtml" }, DOMisReady: true },
        src: "httpsr2://book/first.xhtml",
    };
    const view = guest as unknown as IReadiumElectronWebview;
    const active = [view];
    const READIUM2 = { getActiveWebViews: () => active };
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: { READIUM2 } });
    try {
        const { getCurrentReadingLocation, isCurrentReadingSelection, locationHandleIpcMessage, setReadingLocationSaver } =
            await import("@r2-navigator-js/electron/renderer/location");
        const save = jest.fn();
        setReadingLocationSaver(save);
        const publish = (path: string, startOffset = 0) => {
            const payload = {
                locEventID: 1, locations: {}, userInteract: true,
                selectionInfo: { cleanText: "Title", rangeInfo: { startOffset, endOffset: startOffset + 5 } },
            };
            locationHandleIpcMessage(R2_EVENT_READING_LOCATION, [payload, path], view);
            return getCurrentReadingLocation();
        };

        const first = publish("/first.xhtml");
        expect(isCurrentReadingSelection(first)).toBe(true);
        guest.READIUM2.DOMisReady = false;
        expect(isCurrentReadingSelection(first)).toBe(false);
        publish("/first.xhtml");
        guest.READIUM2.link = { Href: "second.xhtml" };
        guest.src = "httpsr2://book/second.xhtml";
        guest.READIUM2.DOMisReady = true;
        expect(isCurrentReadingSelection(first)).toBe(false);
        publish("/first.xhtml");
        expect(save).toHaveBeenCalledTimes(1);

        const second = publish("/second.xhtml");
        expect(isCurrentReadingSelection(second)).toBe(true);
        expect(isCurrentReadingSelection(first)).toBe(false);
        const replacement = publish("/second.xhtml", 6);
        expect(isCurrentReadingSelection(second)).toBe(false);
        active.pop();
        expect(isCurrentReadingSelection(replacement)).toBe(false);
        active.push(view);
        locationHandleIpcMessage(R2_EVENT_READING_LOCATION_CLEAR_SELECTION, [], view);
        expect(isCurrentReadingSelection(replacement)).toBe(false);
        expect(replacement.selectionInfo.cleanText).toBe("Title");
    } finally {
        if (originalWindow) {
            Object.defineProperty(globalThis, "window", originalWindow);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    }
});
