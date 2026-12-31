import { EventEmitter } from "node:events";
import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";

import { R2_EVENT_CARET_BROWSING, R2_EVENT_CARET_BROWSING_SHORTCUT } from "@r2-navigator-js/electron/common/events";
import { installCaretBrowsing } from "@r2-navigator-js/electron/main/caret-browsing";
import { CaretKeyModifierTracker, isCaretNavigationKey, isCaretToggleShortcut, isReadingSelectionAnchor, moveReadingCaretByPage, placeReadingCaret, readingCaretRect, revealScrollableSelection } from "@r2-navigator-js/electron/renderer/webview/caret-browsing";

function createReader() {
    const handle = jest.fn<(channel: string, callback: (event: { senderFrame: object }, shortcut?: object) => boolean | undefined) => void>();
    const reader = Object.assign(new EventEmitter(), { mainFrame: {}, ipc: { handle } });
    installCaretBrowsing(reader as unknown as Electron.WebContents);
    const handlers = new Map(handle.mock.calls);
    const toggle = handlers.get(R2_EVENT_CARET_BROWSING);
    const setShortcut = handlers.get(R2_EVENT_CARET_BROWSING_SHORTCUT);
    expect(toggle).toBeDefined();
    expect(setShortcut).toBeDefined();
    return {
        toggle: (senderFrame = reader.mainFrame, shortcut?: object) => toggle({ senderFrame }, shortcut),
        setShortcut: (shortcut: object, senderFrame = reader.mainFrame) => setShortcut({ senderFrame }, shortcut),
        attach: (url = "httpsr2://book/chapter.xhtml") => {
            const guest = Object.assign(new EventEmitter(), {
                caretBrowsingEnabled: false,
                getURL: () => url,
                send: jest.fn(),
            });
            reader.emit("did-attach-webview", {}, guest);
            guest.emit("dom-ready");
            return guest;
        },
    };
}

test("caret browsing follows each reader across chapters and both views of a spread", () => {
    const reader = createReader();
    const otherBook = createReader().attach();
    const pdf = reader.attach("thoriumhttps://reader/index_pdf.html");
    expect(reader.toggle()).toBeUndefined();
    const first = reader.attach();
    expect(reader.toggle({})).toBeUndefined();
    expect(first.send).not.toHaveBeenCalled();
    expect(reader.toggle()).toBe(true);
    expect(first.caretBrowsingEnabled).toBe(true);
    expect(first.send).toHaveBeenCalledWith(R2_EVENT_CARET_BROWSING, true, undefined);
    expect(pdf.caretBrowsingEnabled).toBe(false);
    expect(otherBook.caretBrowsingEnabled).toBe(false);

    first.emit("dom-ready");
    expect(first.send).toHaveBeenCalledTimes(2);
    const second = reader.attach();
    expect(second.caretBrowsingEnabled).toBe(true);
    first.emit("destroyed");
    expect(reader.toggle()).toBe(false);
    expect(first.send).toHaveBeenCalledTimes(2);
    expect(second.caretBrowsingEnabled).toBe(false);
    expect(second.send).toHaveBeenLastCalledWith(R2_EVENT_CARET_BROWSING, false, undefined);
});

test("a reused guest loses caret mode outside the publication and restores it on return", () => {
    const reader = createReader();
    const guest = reader.attach();
    expect(reader.toggle()).toBe(true);
    guest.getURL = () => "thoriumhttps://reader/index_pdf.html";
    guest.emit("dom-ready");
    expect(guest.caretBrowsingEnabled).toBe(false);
    expect(reader.toggle()).toBeUndefined();
    expect(guest.send).toHaveBeenCalledTimes(1);
    guest.getURL = () => "httpsr2://book/next.xhtml";
    guest.emit("dom-ready");
    expect(guest.caretBrowsingEnabled).toBe(true);
    expect(guest.send).toHaveBeenCalledTimes(2);
    expect(guest.send).toHaveBeenLastCalledWith(R2_EVENT_CARET_BROWSING, true, undefined);
});

test("paging uses paragraph geometry at a boundary and leaves an unmeasurable selection alone", () => {
    const dom = new JSDOM("<p>First</p><p>Second</p>");
    try {
        const doc = dom.window.document;
        const root = doc.documentElement;
        Object.defineProperty(doc, "scrollingElement", { value: root });
        const paragraph = doc.querySelector("p");
        const selection = doc.getSelection();
        const options = { previous: false, extend: true, horizontal: false, rtl: false };
        expect(moveReadingCaretByPage(doc, options)).toBe(false);
        dom.window.Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
        const rect = new dom.window.DOMRect(12, 14, 220, 32);
        paragraph.getClientRects = () => [rect] as unknown as DOMRectList;
        selection.collapse(paragraph, 0);
        expect(readingCaretRect(doc)).toBe(rect);
        selection.modify = jest.fn<Selection["modify"]>();
        // A single screen has no further scroll offset in either direction.
        expect(moveReadingCaretByPage(doc, options)).toBe(true);
        expect(selection.modify).toHaveBeenCalledWith("extend", "forward", "documentboundary");
        selection.extend(paragraph.firstChild, 3);
        expect(moveReadingCaretByPage(doc, options)).toBe(false);
        expect(revealScrollableSelection(doc)).toBe(false);
        expect(selection.toString()).toBe("Fir");
        expect(selection.modify).toHaveBeenCalledTimes(1);
    } finally {
        dom.window.close();
    }
});

test("caret placement uses the current location and preserves an existing backwards selection", () => {
    const dom = new JSDOM("<p id='old'>Before</p><p id='current'>Now <em>read this</em></p>");
    try {
        const doc = dom.window.document;
        const selection = doc.getSelection();
        const locationHashOverride = doc.getElementById("current");
        const textNode = doc.querySelector("em").firstChild;
        const start = (node: Node, offset: number) => placeReadingCaret(doc, {
            locationHashOverride,
            lastClickedTextChar: { textNode: node, textNodeOffset: offset },
        });
        start(doc.getElementById("old").firstChild, 0);
        expect(selection.anchorNode).toBe(locationHashOverride);
        start(textNode, 100);
        expect(selection.anchorNode).toBe(locationHashOverride);
        start(textNode, 5);
        expect(selection.anchorNode).toBe(textNode);
        expect(selection.anchorOffset).toBe(5);
        selection.extend(locationHashOverride.firstChild, 0);
        start(textNode, 0);
        expect(selection.toString()).toBe("Now read ");
        expect(selection.anchorOffset).toBe(5);
        expect(selection.focusNode).toBe(locationHashOverride.firstChild);
    } finally {
        dom.window.close();
    }
});

test("delayed focus at the anchor follows the moving endpoint in either direction and ignores other targets", () => {
    const dom = new JSDOM("<h2><em>Preface</em></h2><p>Second page</p><a>Next</a>");
    try {
        const doc = dom.window.document;
        const heading = doc.querySelector("h2");
        const paragraph = doc.querySelector("p");
        const first = heading.querySelector("em").firstChild;
        const second = paragraph.firstChild;
        dom.window.Range.prototype.getClientRects = function() {
            expect(this.collapsed).toBe(true);
            return [new dom.window.DOMRect(this.startContainer === first ? 20 : 900, 0, 0, 20)] as unknown as DOMRectList;
        };
        const selection = doc.getSelection();
        selection.collapse(first, 0);
        expect(isReadingSelectionAnchor(heading)).toBe(false);
        selection.extend(second, 4);
        expect(isReadingSelectionAnchor(heading)).toBe(true);
        expect(isReadingSelectionAnchor(doc.querySelector("a"))).toBe(false);
        expect(readingCaretRect(doc).left).toBe(900);

        selection.collapse(second, 4);
        selection.extend(first, 0);
        expect(isReadingSelectionAnchor(paragraph)).toBe(true);
        expect(isReadingSelectionAnchor(heading)).toBe(false);
        expect(readingCaretRect(doc).left).toBe(20);
        expect(selection.toString()).toBe("PrefaceSeco");
    } finally {
        dom.window.close();
    }
});

test("scrollable reflow reveals only the moving edge of a forward or backward selection without rebuilding the range", () => {
    const dom = new JSDOM("<p>First</p><p>Second</p>");
    try {
        const doc = dom.window.document;
        const root = doc.documentElement;
        Object.defineProperty(root, "clientHeight", { value: 400 });
        Object.defineProperty(doc, "scrollingElement", { value: root });
        const [first, second] = Array.from(doc.querySelectorAll("p"), p => p.firstChild);
        const selection = doc.getSelection();
        dom.window.Range.prototype.getClientRects = function() {
            const y = this.startContainer === first ? 12.5 : 518.75;
            return [new dom.window.DOMRect(5, y - root.scrollTop, 0, 20)] as unknown as DOMRectList;
        };
        selection.collapse(first, 1);
        expect(revealScrollableSelection(doc)).toBe(false);
        selection.extend(second, 2);
        const forward = selection.getRangeAt(0);
        expect(revealScrollableSelection(doc)).toBe(true);
        expect(root.scrollTop).toBe(139);
        expect(selection.getRangeAt(0)).toBe(forward);
        expect(selection.toString()).toBe("irstSe");
        root.scrollTop = 300;
        expect(revealScrollableSelection(doc)).toBe(true);
        expect(root.scrollTop).toBe(300);

        selection.collapse(second, 2);
        selection.extend(first, 1);
        const backward = selection.getRangeAt(0);
        expect(revealScrollableSelection(doc)).toBe(true);
        expect(root.scrollTop).toBe(12);
        expect(selection.getRangeAt(0)).toBe(backward);
        expect(selection.anchorNode).toBe(second);
        expect(selection.focusNode).toBe(first);
        expect(selection.toString()).toBe("irstSe");
    } finally {
        dom.window.close();
    }
});

test("only caret mode reserves native navigation keys, leaving shortcuts for annotations and chapter changes", () => {
    for (const code of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]) {
        expect(isCaretNavigationKey(false, code)).toBe(false);
        expect(isCaretNavigationKey(true, code)).toBe(true);
    }
    for (const code of ["F7", "KeyA", "KeyQ", "ShiftLeft", "Tab"]) {
        expect(isCaretNavigationKey(true, code)).toBe(false);
    }
});

test("backwards RTL paging follows the moving endpoint and rolls back a hit on the wrong side", () => {
    const dom = new JSDOM("<p>First</p><p>Second</p><p>Third</p>");
    try {
        const doc = dom.window.document;
        const root = doc.documentElement;
        Object.defineProperties(root, { clientWidth: { value: 640 }, clientHeight: { value: 400 } });
        Object.defineProperty(doc, "scrollingElement", { value: root });
        root.scrollLeft = -1280;
        const [first, second, third] = Array.from(doc.querySelectorAll("p"), (p) => p.firstChild);
        const selection = doc.getSelection();
        selection.collapse(third, 3);
        selection.extend(second, 2);
        dom.window.Range.prototype.getClientRects = function() {
            return [new dom.window.DOMRect(this.startContainer === second ? 420 : 123, 120, 0, 20)] as unknown as DOMRectList;
        };
        const target = doc.createRange();
        target.setStart(first, 1);
        const hit = jest.fn<Document["caretRangeFromPoint"]>(() => target);
        doc.caretRangeFromPoint = hit;
        const options = { previous: true, extend: true, horizontal: true, rtl: true };
        expect(moveReadingCaretByPage(doc, options)).toBe(true);
        expect(hit).toHaveBeenCalledWith(420, 130);
        expect(root.scrollLeft).toBe(-640);
        expect(selection.anchorNode).toBe(third);
        expect(selection.focusNode).toBe(first);
        expect(selection.toString()).toBe("irstSecondThi");

        target.setStart(second, 4);
        expect(moveReadingCaretByPage(doc, options)).toBe(false);
        expect(root.scrollLeft).toBe(-640);
        expect(selection.toString()).toBe("irstSecondThi");
        expect(moveReadingCaretByPage(doc, { ...options, previous: false, extend: false })).toBe(true);
        expect(root.scrollLeft).toBe(-1280);
        expect(selection.isCollapsed).toBe(true);
        expect(selection.focusNode).toBe(second);
        expect(selection.focusOffset).toBe(4);
    } finally {
        dom.window.close();
    }
});

test("the configured toggle shortcut reaches guests before caret mode is enabled", () => {
    const reader = createReader();
    const guest = reader.attach();
    const home = { key: "Home", alt: false, control: false, shift: false, meta: false };
    reader.setShortcut(home, {});
    expect(guest.send).not.toHaveBeenCalled();
    reader.setShortcut(home);
    expect(guest.caretBrowsingEnabled).toBe(false);
    expect(guest.send).toHaveBeenLastCalledWith(R2_EVENT_CARET_BROWSING, false, home);
    expect(reader.toggle()).toBe(true);
    expect(guest.send).toHaveBeenLastCalledWith(R2_EVENT_CARET_BROWSING, true, home);
    const pageDown = { ...home, key: "PageDown" };
    expect(reader.toggle(reader.mainFrame, pageDown)).toBe(false);
    expect(guest.send).toHaveBeenLastCalledWith(R2_EVENT_CARET_BROWSING, false, pageDown);
    const nextChapter = reader.attach("httpsr2://book/next.xhtml");
    expect(nextChapter.send).toHaveBeenLastCalledWith(R2_EVENT_CARET_BROWSING, false, pageDown);
});

test("a remapped toggle matches exactly, so Shift+Home still extends a selection", () => {
    const home = { key: "Home", alt: false, control: false, shift: false, meta: false };
    const ev = { code: "Home", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    expect(isCaretToggleShortcut(home, ev)).toBe(true);
    expect(isCaretToggleShortcut(home, { ...ev, shiftKey: true })).toBe(false);
    expect(isCaretToggleShortcut(home, { ...ev, ctrlKey: true })).toBe(false);
    expect(isCaretToggleShortcut({ key: "F7" }, { ...ev, code: "F7" })).toBe(true);
    expect(isCaretToggleShortcut(undefined, ev)).toBe(false);
});

test("modifier release order does not change a navigation keyup", () => {
    const plain = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    const home = { key: "Home", alt: false, control: false, shift: false, meta: false };

    // Caret browsing off: Shift+Home with Shift released first is not a toggle.
    const off = new CaretKeyModifierTracker();
    off.recordKeyDown("Home", { ...plain, shiftKey: true });
    const { caretNavigation, ...shiftHome } = off.resolveKeyUp(false, "Home", plain);
    expect(caretNavigation).toBe(false);
    expect(shiftHome.shiftKey).toBe(true);
    expect(isCaretToggleShortcut(home, { code: "Home", ...shiftHome })).toBe(false);

    // Caret browsing on: Ctrl+PageDown with Ctrl released first stays a
    // chapter shortcut instead of caret navigation.
    const on = new CaretKeyModifierTracker();
    on.recordKeyDown("PageDown", { ...plain, ctrlKey: true });
    expect(on.resolveKeyUp(true, "PageDown", plain))
        .toMatchObject({ ctrlKey: true, caretNavigation: false });

    // Plain PageDown is still caret navigation, and a keyup with no recorded
    // keydown uses the event modifiers as-is.
    on.recordKeyDown("PageDown", plain);
    expect(on.resolveKeyUp(true, "PageDown", plain))
        .toMatchObject({ ctrlKey: false, caretNavigation: true });
    expect(on.resolveKeyUp(true, "PageDown", { ...plain, ctrlKey: true }))
        .toMatchObject({ ctrlKey: true, caretNavigation: false });
});

test("auto-repeat after a modifier release keeps the initial gesture", () => {
    const plain = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

    // Shift+Home held, Shift released, then the OS repeats Home without
    // Shift: the repeat must not overwrite the recorded Shift, or the
    // keyup would read as a plain Home toggle.
    const shiftHome = new CaretKeyModifierTracker();
    shiftHome.recordKeyDown("Home", { ...plain, shiftKey: true });
    shiftHome.recordKeyDown("Home", plain, false, true);
    expect(shiftHome.recordedModifiers("Home")?.shiftKey).toBe(true);
    expect(shiftHome.resolveKeyUp(false, "Home", plain).shiftKey).toBe(true);

    // Ctrl+PageDown held, Ctrl released, then a repeat PageDown: still a
    // chapter shortcut, not caret navigation.
    const chapter = new CaretKeyModifierTracker();
    chapter.recordKeyDown("PageDown", { ...plain, ctrlKey: true });
    chapter.recordKeyDown("PageDown", plain, false, true);
    expect(chapter.recordedModifiers("PageDown")?.ctrlKey).toBe(true);
    expect(chapter.resolveKeyUp(true, "PageDown", plain))
        .toMatchObject({ ctrlKey: true, caretNavigation: false });

    // A plain Home toggle held while Shift is pressed: repeats stay the
    // plain toggle gesture, so they keep being suppressed as one.
    const toggle = new CaretKeyModifierTracker();
    toggle.recordKeyDown("Home", plain, true);
    toggle.recordKeyDown("Home", { ...plain, shiftKey: true }, true, true);
    expect(toggle.recordedModifiers("Home")?.shiftKey).toBe(false);
    expect(toggle.resolveKeyUp(true, "Home", { ...plain, shiftKey: true }).shiftKey).toBe(false);

    // A fresh (non-repeat) press replaces a stale record, e.g. after a
    // missed keyup, and a repeat with no record is recorded as-is.
    const stale = new CaretKeyModifierTracker();
    stale.recordKeyDown("Home", { ...plain, shiftKey: true });
    stale.recordKeyDown("Home", plain);
    expect(stale.recordedModifiers("Home")?.shiftKey).toBe(false);
    stale.resolveKeyUp(false, "Home", plain);
    stale.recordKeyDown("Home", plain, false, true);
    expect(stale.recordedModifiers("Home")?.shiftKey).toBe(false);
});
