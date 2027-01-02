/* eslint-disable @typescript-eslint/no-require-imports -- Load DOM and platform-dependent modules after setting up each simulated platform. */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { combineReducers, legacy_createStore as createStore } from "redux";
import { keyboardActions } from "readium-desktop/common/redux/actions";
import { keyboardReducer } from "readium-desktop/common/redux/reducers/keyboard";
import { settingsReducer } from "readium-desktop/common/redux/reducers/settings";
import { installLibraryDom } from "./libraryDom";

let mockPlatform: string;
jest.mock("node:os", () => ({ ...jest.requireActual<object>("node:os"), platform: () => mockPlatform }));
jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() } }));
jest.mock("readium-desktop/renderer/common/translator.context", () => ({
    TranslatorContext: require("react").createContext({ translate: (key: string) => key, __: (key: string) => key }),
}));
jest.mock("readium-desktop/renderer/common/components/SVG", () => ({ __esModule: true, default: (): null => null }));
jest.mock("readium-desktop/renderer/assets/styles/components/annotations.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/blocks.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/dropdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/inputs.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/keyboardsShortcuts.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/settings.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/global.scss", () => ({}));

let restoreDom: () => void;
let unmount: () => Promise<void>;
let act: typeof import("react").act;
beforeEach(() => {
    jest.resetModules();
    restoreDom = installLibraryDom();
    jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask", "setImmediate"] });
});
afterEach(async () => {
    await unmount?.();
    jest.useRealTimers();
    restoreDom();
});

async function renderSettings(platform: string, locale = "en") {
    mockPlatform = platform;
    Object.defineProperty(navigator, "keyboard", { value: { getLayoutMap: async () => new Map([["KeyQ", "a"]]) } });
    const React = require("react") as typeof import("react");
    const { Provider } = require("react-redux") as typeof import("react-redux");
    const { createRoot } = require("react-dom/client") as typeof import("react-dom/client");
    const { default: KeyboardSettings, AdvancedTrigger } =
        require("readium-desktop/renderer/library/components/settings/KeyboardSettings") as typeof import("readium-desktop/renderer/library/components/settings/KeyboardSettings");
    act = React.act;
    const store = createStore(combineReducers({ keyboard: keyboardReducer, settings: settingsReducer, i18n: () => ({ locale }) }));
    jest.spyOn(store, "dispatch");
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    unmount = async () => {
        await act(async () => root.unmount());
        unmount = undefined;
    };
    await act(async () => root.render(<Provider store={store}>
        <div id="advanced"><AdvancedTrigger /></div>
        <KeyboardSettings />
    </Provider>));
    return store;
}

const edit = (name: string) => document.getElementById("keyEditButt_" + name);
const select = () => document.querySelector("select");
const save = () => document.querySelector<HTMLButtonElement>("button[aria-label^=\"settings.keyboard.save\"]");

async function capture(...codes: string[]) {
    const input = document.querySelector<HTMLInputElement>("input[size=\"1\"]");
    await act(async () => {
        input.focus();
        for (const code of codes) input.dispatchEvent(new KeyboardEvent("keydown", { code, bubbles: true }));
        for (const code of codes.reverse()) input.dispatchEvent(new KeyboardEvent("keyup", { code, bubbles: true }));
    });
}

test.each([
    ["darwin", "Option", "Command"], ["win32", "Alt", "Meta"], ["linux", "Alt", "Meta"],
])("%s names modifiers in the editor and saves physical keys independently from their local labels", async (platform, alt, meta) => {
    const store = await renderSettings(platform);
    await act(async () => edit("FocusToolbar").click());
    await capture("AltLeft", "MetaLeft", "KeyQ");
    expect(select().value).toBe("KeyQ");
    expect(select().selectedOptions[0].textContent).toBe("A");
    for (const label of [alt, meta]) {
        expect(document.querySelector<HTMLInputElement>("input[aria-label=\"" + label + "\"]").checked).toBe(true);
    }
    const label = alt.toUpperCase() + " " + meta.toUpperCase() + " A";
    expect(save().getAttribute("aria-label")).toContain(label);
    await act(async () => save().click());
    expect(store.getState().keyboard.shortcuts.FocusToolbar).toMatchObject({
        key: "KeyQ", alt: true, meta: true, control: false, shift: false,
    });
    expect(store.dispatch).toHaveBeenCalledWith(keyboardActions.setShortcuts.build(store.getState().keyboard.shortcuts, true));
    expect(edit("FocusToolbar").getAttribute("aria-label")).toContain(label);
    await act(async () => { jest.advanceTimersByTime(100); });
    expect(document.activeElement).toBe(edit("FocusToolbar"));
});

test.skip("TODO #4321: unmount removes the capture-phase shortcut listener", async () => {
    const added = jest.spyOn(document, "addEventListener");
    await renderSettings("linux");
    const captureListener = added.mock.calls.filter(([name, , options]) =>
        name === "keyup" && typeof options === "object" && options.capture && options.passive === false).at(-1)[1];
    const removed = jest.spyOn(document, "removeEventListener");
    await unmount();
    expect(removed).toHaveBeenCalledWith("keyup", captureListener, true);
});

test("capture skips navigation and modifier-only input, and flags duplicate shortcuts only in overlapping scopes", async () => {
    const store = await renderSettings("linux");
    const warning = (id: string) => edit(id).closest("li").querySelector("h3").parentElement.style.borderColor;
    const { NavigateNextLibraryPage, NavigateNextOPDSPage } = store.getState().keyboard.shortcuts;
    expect(NavigateNextLibraryPage.key).toBe(NavigateNextOPDSPage.key);
    expect(warning("NavigateNextLibraryPage")).toBe("");
    expect(warning("NavigateNextOPDSPage")).toBe("");
    await act(async () => edit("FocusToolbar").click());
    const sink = document.querySelector<HTMLInputElement>("input[size=\"1\"]");
    const paste = new Event("input", { bubbles: true, cancelable: true });
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(sink, "pasted text");
        sink.dispatchEvent(paste);
    });
    expect(paste.defaultPrevented).toBe(true);
    expect(sink.value).toBe("");
    await capture("ControlLeft", "ShiftLeft", "Tab");
    await capture("");
    expect(select().value).toBe("KeyT");
    await capture("ControlLeft", "KeyF");
    expect(select().parentElement.style.borderColor).toBe("red");
    expect(store.getState().keyboard.shortcuts.FocusToolbar.key).toBe("KeyT");
    await act(async () => save().click());
    expect(warning("FocusToolbar")).toBe("red");
    expect(warning("FocusSearch")).toBe("red");
    await act(async () => edit("FocusToolbar").click());
    await capture("ControlLeft", "KeyT");
    expect(select().parentElement.style.borderColor).toBe("");
    await act(async () => save().click());
    expect(warning("FocusToolbar")).toBe("");
    expect(warning("FocusSearch")).toBe("");
});

test("the RTL settings menu distinguishes editing and reloading user shortcuts from resetting defaults", async () => {
    const store = await renderSettings("linux", "ar");
    const description = "settings.keyboard.list.FocusToolbar.description";
    const help = document.querySelector<HTMLButtonElement>("button[aria-label=\"" + description + "\"]");
    await act(async () => help.click());
    expect(document.querySelector("[role=\"tooltip\"]").textContent).toBe(description);
    await act(async () => {
        help.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    });
    expect(document.querySelector("[role=\"tooltip\"]")).toBeNull();
    await act(async () => document.getElementById("disableTooltips").click());
    expect(store.getState().settings.disableKeyboardShortcutsTooltips).toBe(true);
    expect(store.getState().keyboard.disableKeyboardShortcutsTooltips).toBe(true);
    const trigger = document.querySelector<HTMLButtonElement>("#advanced button");
    await act(async () => {
        trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        trigger.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        trigger.click();
    });
    const command = (suffix: string) => Array.from(document.querySelectorAll("button"))
        .find(el => el.textContent === "settings.keyboard." + suffix);
    expect(command("editUserJson").dir).toBe("rtl");
    await act(async () => command("editUserJson").click());
    expect(store.dispatch).toHaveBeenLastCalledWith(keyboardActions.showShortcuts.build(true));
    await act(async () => command("loadUserJson").click());
    expect(store.dispatch).toHaveBeenLastCalledWith(keyboardActions.reloadShortcuts.build(false));
    await act(async () => command("resetDefaults").click());
    expect(store.dispatch).toHaveBeenLastCalledWith(keyboardActions.reloadShortcuts.build(true));
});
