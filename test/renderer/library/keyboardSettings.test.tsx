import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import os from "node:os";
import * as React from "react";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { defaultKeyboardShortcuts, TKeyboardShortcutId, TKeyboardShortcutsMap } from "readium-desktop/common/keyboard";
import { setLocale, translator } from "readium-desktop/common/services/translator";
import { TranslatorContext } from "readium-desktop/renderer/common/translator.context";
import en from "readium-desktop/resources/locales/en.json";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() } }));
jest.mock("readium-desktop/renderer/common/components/SVG", () => (): null => null);
jest.mock("readium-desktop/renderer/assets/styles/components/blocks.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/dropdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/inputs.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/keyboardsShortcuts.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/settings.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/global.scss", () => ({}));

const dom = new JSDOM("<!doctype html><body><main></main></body>", { pretendToBeVisual: true, url: "http://localhost" });
const globals = new Map<string, PropertyDescriptor | undefined>();
beforeAll(async () => {
    const environment: Record<string, unknown> = {
        IS_REACT_ACT_ENVIRONMENT: true, CSS: { escape: jest.requireActual("css.escape") },
        ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    };
    for (const key of [
        "window", "document", "navigator", "Node", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLSelectElement",
        "HTMLFieldSetElement", "HTMLIFrameElement", "HTMLTextAreaElement", "HTMLAnchorElement", "SVGElement", "Element",
        "Event", "MouseEvent", "KeyboardEvent", "NodeFilter", "DocumentFragment", "MutationObserver", "CustomEvent",
        "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
    ]) environment[key] = dom.window[key as keyof Window];
    for (const [key, value] of Object.entries(environment)) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    await setLocale("en");
});
afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

async function renderShortcuts(shortcuts: Partial<TKeyboardShortcutsMap>) {
    const KeyboardSettings = jest.requireActual<typeof import("readium-desktop/renderer/library/components/settings/KeyboardSettings")>(
        "readium-desktop/renderer/library/components/settings/KeyboardSettings").default;
    const root = jest.requireActual<typeof import("react-dom/client")>("react-dom/client").createRoot(document.querySelector("main"));
    const store = createStore(() => ({
        i18n: { locale: "en" }, settings: { disableKeyboardShortcutsTooltips: false },
        keyboard: { shortcuts },
    }));
    await React.act(async () => root.render(
        <Provider store={store}><TranslatorContext.Provider value={translator}><KeyboardSettings /></TranslatorContext.Provider></Provider>,
    ));
    return root;
}

test("each configured command exposes its own description and Shift exactly when assigned", async () => {
    const root = await renderShortcuts(defaultKeyboardShortcuts);
    try {
        for (const id of Object.keys(defaultKeyboardShortcuts) as TKeyboardShortcutId[]) {
            const command = en.settings.keyboard.list[id];
            const edit = document.getElementById("keyEditButt_" + id);
            const row = edit.closest("li");
            const help = row.querySelector("button");
            const description = document.getElementById(help.getAttribute("aria-describedby"));
            const keys = document.getElementById(edit.getAttribute("aria-describedby"));
            expect(help.getAttribute("aria-label")).toBe(`${en.publication.accessibility.moreInformation} (${command.name})`);
            expect(row.contains(description)).toBe(true);
            expect(description.textContent).toBe(command.description);
            expect(row.contains(keys)).toBe(true);
            expect(keys.textContent.match(/\bSHIFT\b/g) || []).toHaveLength(defaultKeyboardShortcuts[id].shift ? 1 : 0);
        }
    } finally {
        await React.act(async () => root.unmount());
    }
});

test("shortcut help describes configured modifiers and search updates the existing status", async () => {
    const root = await renderShortcuts({ FocusSearch: { key: "F8", shift: true, control: true, alt: true, meta: true } });
    try {
        const command = en.settings.keyboard.list.FocusSearch;
        const edit = document.getElementById("keyEditButt_FocusSearch");
        const row = edit.closest("li");
        const help = row.querySelector("button");
        expect(help.getAttribute("aria-label")).toBe(`${en.publication.accessibility.moreInformation} (${command.name})`);
        expect(document.getElementById(help.getAttribute("aria-describedby")).textContent).toBe(command.description);
        const spoken = os.platform() === "darwin" ? "SHIFT CTRL OPTION COMMAND F8" : "SHIFT CTRL ALT META F8";
        const keys = document.getElementById(edit.getAttribute("aria-describedby"));
        expect(keys.textContent.trim()).toBe(spoken);
        expect(keys.hidden).toBe(true);
        expect(edit.getAttribute("aria-label")).not.toContain("F8");

        const search = document.querySelector<HTMLInputElement>("input[type=text]");
        const status = document.querySelector("[role=status]");
        expect(status.textContent).toBe("");
        const searchFor = async (value: string) => React.act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, value);
            search.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await searchFor(en.settings.keyboard.list.ToggleCaretBrowsing.name);
        expect(status.textContent).toBe(en.settings.keyboard.noShortcutFound);
        expect(row.isConnected).toBe(false);
        await searchFor("");
        expect(document.querySelector("[role=status]")).toBe(status);
        expect(status.textContent).toBe("");
        expect(document.getElementById("keyEditButt_FocusSearch")).toBeTruthy();
    } finally {
        await React.act(async () => root.unmount());
    }
});

async function openShortcutEditor(edit: HTMLElement) {
    jest.useFakeTimers();
    try {
        await React.act(async () => edit.click());
        await React.act(async () => { await jest.advanceTimersByTimeAsync(100); });
    } finally {
        jest.useRealTimers();
    }
}

test("a saved conflict describes the edit command without announcing the warning again when opened", async () => {
    const root = await renderShortcuts({
        FocusMainDeep: { key: "F7" },
        ToggleCaretBrowsing: defaultKeyboardShortcuts.ToggleCaretBrowsing,
    });
    try {
        const edit = document.getElementById("keyEditButt_FocusMainDeep");
        const row = edit.closest("li");
        const descriptions = edit.getAttribute("aria-describedby").split(" ").map(id => document.getElementById(id).textContent.trim());
        const warning = "This shortcut is also assigned to Toggle caret browsing.";
        expect(descriptions).toEqual(["F7", warning]);
        expect(row.querySelector("[role=status]")).toBeNull();
        await openShortcutEditor(edit);
        expect(row.querySelector("[role=status]").textContent).toBe("");
        const save = row.querySelector("button[aria-label^=Save]");
        expect(document.getElementById(save.getAttribute("aria-describedby")).textContent).toBe(warning);
        const select = row.querySelector("select");
        await React.act(async () => {
            select.value = "F8";
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(row.textContent).not.toContain(warning);
        expect(save.hasAttribute("aria-describedby")).toBe(false);
    } finally {
        await React.act(async () => root.unmount());
    }
});

test("capturing a shortcut reports the key and overlapping commands only, then updates on modifier changes", async () => {
    const root = await renderShortcuts({
        FocusMainDeep: defaultKeyboardShortcuts.FocusMainDeep,
        ToggleCaretBrowsing: defaultKeyboardShortcuts.ToggleCaretBrowsing,
        ToggleScreenReaderOptimize: { key: "F7" },
    });
    try {
        const edit = document.getElementById("keyEditButt_FocusMainDeep");
        const row = edit.closest("li");
        const savedKeys = edit.getAttribute("aria-describedby");
        await openShortcutEditor(edit);
        const status = row.querySelector("[role=status]");
        const capture = row.querySelector<HTMLInputElement>("input[type=text]");
        expect(status.textContent).toBe("");
        expect(status.getAttribute("aria-atomic")).toBe("true");
        await React.act(async () => {
            capture.focus();
            capture.dispatchEvent(new KeyboardEvent("keyup", { code: "F7", key: "F7", bubbles: true }));
        });
        const warning = "This shortcut is also assigned to Toggle caret browsing.";
        expect(status.textContent.trim()).toBe("F7 " + warning);
        expect(document.activeElement).toBe(capture);
        expect(edit.getAttribute("aria-describedby")).toBe(savedKeys);
        expect(document.getElementById(savedKeys).textContent.trim().replace(/\s+/g, " ")).toBe("SHIFT CTRL F10");
        const save = row.querySelector("button[aria-label^=Save]");
        expect(document.getElementById(save.getAttribute("aria-describedby")).textContent).toBe(warning);
        const shift = row.querySelector<HTMLInputElement>("input[aria-label=Shift]");
        await React.act(async () => shift.click());
        expect(status.textContent).toBe("");
        expect(save.hasAttribute("aria-describedby")).toBe(false);
        await React.act(async () => shift.click());
        expect(status.textContent).toBe(warning);
        expect(row.querySelectorAll("[role=status]")).toHaveLength(1);
        expect(row.querySelector("[role=status]")).toBe(status);
    } finally {
        await React.act(async () => root.unmount());
    }
});
