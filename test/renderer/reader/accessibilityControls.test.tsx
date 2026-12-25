import * as React from "react";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { useLocale } from "react-aria-components";
import { JSDOM } from "jsdom";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { Slider } from "readium-desktop/renderer/reader/components/ReaderSettings/Slider";
import { DocumentLanguage } from "readium-desktop/renderer/common/components/DocumentLanguage";
import { Provider } from "react-redux";
import { createStore } from "redux";

jest.mock("readium-desktop/renderer/assets/styles/components/settings.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/clock-reverse-icon.svg", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/Minus-Bold.svg", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/Plus-bold.svg", () => ({}));
jest.mock("readium-desktop/renderer/common/components/SVG", () => ({ __esModule: true, default: () => <span /> }));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({
    useTranslator: () => [(key: string, args?: { setting: string }) => (args ? `${key}: ${args.setting}` : key)],
}));

let dom: JSDOM;
let root: Root;
let host: HTMLDivElement;
const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
    dom = new JSDOM("<!doctype html><html><body></body></html>");
    for (const [key, value] of Object.entries({
        window: dom.window,
        document: dom.window.document,
        IS_REACT_ACT_ENVIRONMENT: true,
    })) {
        savedGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
});
beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
});
afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of savedGlobals) {
        if (descriptor) {
            Object.defineProperty(globalThis, key, descriptor);
        } else {
            Reflect.deleteProperty(globalThis, key);
        }
    }
});

const option = {
    title: "Word spacing",
    defaultValue: "0",
    parameter: "wordSpacing" as const,
    altParameter: "0",
    rem: true,
};

test("spacing adjustments advance repeatedly, stop at bounds, and expose actual values", () => {
    const save = jest.fn();
    act(() => root.render(<Slider value="0" option={option} set={save} />));
    const range = host.querySelector("input")!;
    const buttons = host.querySelectorAll("button");
    expect(document.getElementById(range.getAttribute("aria-labelledby")!)?.textContent).toBe("Word spacing");
    expect(buttons[2].getAttribute("aria-label")).toContain("Word spacing");
    act(() => buttons[1].click());
    expect(save).not.toHaveBeenCalled();
    act(() => buttons[2].click());
    act(() => buttons[2].click());
    expect(range.value).toBe("2");
    expect(range.getAttribute("aria-valuetext")).toBe("0.125rem");
    expect(save).toHaveBeenLastCalledWith({ wordSpacing: "0.125rem" });
    for (let i = 0; i < 12; i++) {
        act(() => buttons[2].click());
    }
    expect(range.value).toBe(range.max);
    act(() => buttons[0].click());
    expect(range.value).toBe("0");
    expect(range.getAttribute("aria-valuetext")).toBe("reader.settings.column.auto");
});

test("unknown spacing values fall back to a valid index and external values resync", () => {
    const save = jest.fn();
    act(() => root.render(<Slider value="unknown" option={{ ...option, defaultValue: "unknown" }} set={save} />));
    expect(host.querySelector("input")!.value).toBe("0");
    act(() => root.render(<Slider value="0.25rem" option={option} set={save} />));
    expect(host.querySelector("input")!.value).toBe("4");
    act(() => host.querySelectorAll("button")[1].click());
    expect(save).toHaveBeenLastCalledWith({ wordSpacing: "0.1875rem" });
});

test("document and React Aria follow Redux language and direction including regional language tags", () => {
    const LocaleProbe = () => {
        const { locale, direction } = useLocale();
        return <span lang={locale} dir={direction} />;
    };
    const store = createStore((state = { i18n: { locale: "en" } }, action: { type: string; locale?: string }) =>
        action.type === "locale" ? { i18n: { locale: action.locale! } } : state,
    );
    act(() =>
        root.render(
            <Provider store={store}>
                <DocumentLanguage><LocaleProbe /></DocumentLanguage>
            </Provider>,
        ),
    );
    expect(document.documentElement.lang).toBe("en");
    for (const locale of ["ar", "fr", "he-IL", "pt-BR", "fa", ""]) {
        act(() => {
            store.dispatch({ type: "locale", locale });
        });
        expect(document.documentElement.lang).toBe(locale || "en");
        expect(document.documentElement.dir).toBe(["ar", "he-IL", "fa"].includes(locale) ? "rtl" : "ltr");
        expect(host.firstElementChild.getAttribute("lang")).toBe(document.documentElement.lang);
        expect(host.firstElementChild.getAttribute("dir")).toBe(document.documentElement.dir);
    }
});
