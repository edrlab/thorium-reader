import * as React from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import type { Root } from "react-dom/client";
import { translate } from "readium-desktop/common/services/translator";
import type { NavigationAnnouncementHandle } from "readium-desktop/renderer/reader/components/NavigationAnnouncement";

let dom: JSDOM;
let root: Root;
let host: HTMLDivElement;
let announcement: React.RefObject<NavigationAnnouncementHandle>;
let NavigationAnnouncement: typeof import("readium-desktop/renderer/reader/components/NavigationAnnouncement").NavigationAnnouncement;
let formatSelectionAnnouncement: typeof import("readium-desktop/renderer/reader/components/NavigationAnnouncement").formatSelectionAnnouncement;
const savedGlobals = new Map<string, PropertyDescriptor | undefined>();

beforeAll(() => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    for (const [key, value] of Object.entries({
        window: dom.window,
        document: dom.window.document,
        navigator: dom.window.navigator,
        HTMLElement: dom.window.HTMLElement,
        HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
        HTMLInputElement: dom.window.HTMLInputElement,
        HTMLSelectElement: dom.window.HTMLSelectElement,
        SVGElement: dom.window.SVGElement,
        Event: dom.window.Event,
        KeyboardEvent: dom.window.KeyboardEvent,
        Element: dom.window.Element,
        Node: dom.window.Node,
        IS_REACT_ACT_ENVIRONMENT: true,
    })) {
        savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ({ NavigationAnnouncement, formatSelectionAnnouncement } = require("readium-desktop/renderer/reader/components/NavigationAnnouncement"));
});

beforeEach(async () => {
    jest.useFakeTimers();
    host = document.createElement("div");
    document.body.appendChild(host);
    announcement = React.createRef<NavigationAnnouncementHandle>();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    root = (require("react-dom/client") as typeof import("react-dom/client")).createRoot(host);
    await render(true);
});

afterEach(async () => {
    await React.act(async () => root.unmount());
    host.remove();
    jest.useRealTimers();
});

afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of savedGlobals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

async function render(enabled: boolean) {
    await React.act(async () => root.render(<NavigationAnnouncement ref={announcement} enabled={enabled} />));
}

async function announce(message: string) {
    await React.act(async () => announcement.current!.announce(message));
}

async function advance(milliseconds: number) {
    await React.act(async () => jest.advanceTimersByTime(milliseconds));
}

const alert = () => host.querySelector("[role=alert]")!;

test("selection updates use one polite region, separate from explicit navigation speech", async () => {
    const region = host.querySelector('[aria-live="polite"]');
    await announce("Next screen");
    const text = "A & B: 1 < 2";
    const quote = translate("reader.navigation.selectedText", { text });
    expect(quote).toBe("Selected: " + text);
    for (const selection of [quote, undefined, quote, "Selected: Prefac", undefined]) {
        await React.act(async () => root.render(<NavigationAnnouncement ref={announcement} enabled selection={selection} />));
        expect(host.querySelector('[aria-live="polite"]')).toBe(region);
        expect(region.textContent).toBe(selection || "");
    }
    await advance(400);
    expect(alert().textContent).toBe("Next screen");
});

test("announces navigation after 400 ms without creating notification controls or moving focus", async () => {
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    try {
        expect(alert().textContent).toBe("");
        expect(alert().getAttribute("aria-atomic")).toBe("true");
        await announce("Screen next");
        await advance(399);
        expect(alert().textContent).toBe("");
        await advance(1);
        expect(alert().textContent).toBe("Screen next");
        expect(host.querySelector("button, [role=alertdialog]")).toBeNull();
        expect(document.activeElement).toBe(outside);
    } finally {
        outside.remove();
    }
});

test("rapid navigation announces only the final direction after the full debounce", async () => {
    await announce("Screen next");
    await advance(200);
    await announce("Screen previous");
    await advance(399);
    expect(alert().textContent).toBe("");
    await advance(1);
    expect(alert().textContent).toBe("Screen previous");
});

test.each(["Screen next", "Screen previous"])(
    "identical %s navigation clears and restores the same alert",
    async (message) => {
        const region = alert();
        await announce(message);
        await advance(400);
        expect(region.textContent).toBe(message);
        await announce(message);
        expect(alert()).toBe(region);
        expect(region.textContent).toBe("");
        await advance(399);
        expect(region.textContent).toBe("");
        await advance(1);
        expect(region.textContent).toBe(message);
    },
);

test("disabling enhanced mode cancels pending feedback, clears the alert, and ignores navigation", async () => {
    await announce("Screen next");
    await advance(200);
    await render(false);
    await advance(800);
    expect(alert().textContent).toBe("");
    await announce("Screen previous");
    await advance(800);
    expect(alert().textContent).toBe("");
    await render(true);
    await announce("Screen previous");
    await advance(800);
    expect(alert().textContent).toBe("Screen previous");
    await render(false);
    expect(alert().textContent).toBe("");
});

test("unmounting cancels the pending announcement timer", async () => {
    await announce("Screen next");
    await React.act(async () => root.render(null));
    expect(jest.getTimerCount()).toBe(0);
});

test("explicit reading positions are repeatable with enhanced navigation disabled and keep focus", async () => {
    const positionAnnouncement = React.createRef<NavigationAnnouncementHandle>();
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    try {
        await React.act(async () => root.render(<>
            <NavigationAnnouncement ref={announcement} enabled={false} />
            <NavigationAnnouncement ref={positionAnnouncement} enabled />
        </>));
        const regions = host.querySelectorAll("[role=alert]");
        expect(regions).toHaveLength(2);
        const position = "Page 12 -- Progression = 25% -- H1 Chapter 2 / H2 Introduction";
        for (let attempt = 0; attempt < 2; attempt++) {
            await React.act(async () => {
                announcement.current!.announce("Screen next");
                positionAnnouncement.current!.announce(position);
            });
            expect(regions[1].textContent).toBe("");
            await advance(800);
            expect(regions[0].textContent).toBe("");
            expect(regions[1].textContent).toBe(position);
            expect(host.querySelectorAll("[role=alert]")[1]).toBe(regions[1]);
            expect(host.querySelector("button, [role=alertdialog]")).toBeNull();
            expect(document.activeElement).toBe(input);
        }
    } finally {
        input.remove();
    }
});

test("long selections announce a character count that changes as the selection grows or shrinks", () => {
    expect(formatSelectionAnnouncement(undefined, translate)).toBeUndefined();
    expect(formatSelectionAnnouncement("", translate)).toBeUndefined();
    // At and below the limit the selection itself is quoted.
    for (const length of [119, 120]) {
        const text = "a".repeat(length);
        expect(formatSelectionAnnouncement(text, translate)).toBe("Selected: " + text);
    }
    // Past the limit the count is announced, so extending or shrinking the
    // selection always produces a different live-region text.
    expect(formatSelectionAnnouncement("a".repeat(121), translate)).toBe("121 characters selected");
    expect(formatSelectionAnnouncement("a".repeat(122), translate)).toBe("122 characters selected");
    expect(formatSelectionAnnouncement("a".repeat(1990), translate)).toBe("1990 characters selected");
    // Shrinking back across the threshold returns to the quote.
    expect(formatSelectionAnnouncement("a".repeat(120), translate)).toBe("Selected: " + "a".repeat(120));
    // Emoji and combining accents count as single characters (grapheme
    // clusters), not UTF-16 units or code points.
    expect(formatSelectionAnnouncement("\u{1F600}".repeat(121), translate)).toBe("121 characters selected");
    expect(formatSelectionAnnouncement("e\u0301".repeat(120), translate)).toBe("Selected: " + "e\u0301".repeat(120));
    expect(formatSelectionAnnouncement("e\u0301".repeat(121), translate)).toBe("121 characters selected");
    // Flags and ZWJ sequences are one grapheme each too.
    expect(formatSelectionAnnouncement("\u{1F1EE}\u{1F1F3}".repeat(121), translate)).toBe("121 characters selected");
    expect(formatSelectionAnnouncement("\u{1F468}\u200D\u{1F469}\u200D\u{1F467}".repeat(121), translate))
        .toBe("121 characters selected");
});
