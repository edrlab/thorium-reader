import "reflect-metadata";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import * as React from "react";
import type { Root } from "react-dom/client";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { locatorInitialState } from "readium-desktop/common/redux/states/locatorInitialState";
import { setLocale, translator } from "readium-desktop/common/services/translator";
import { TranslatorContext } from "readium-desktop/renderer/common/translator.context";
import { installLibraryDom } from "../library/libraryDom";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() } }));
jest.mock("readium-desktop/renderer/common/hooks/useReaderConfig", () => ({ useReaderConfig: () => "full" }));
for (const stylesheet of ["popoverDialog", "buttons", "inputs", "combobox"]) {
    jest.doMock("readium-desktop/renderer/assets/styles/components/" + stylesheet + ".scss", () => ({}));
}

let GoToPageSection: typeof import("readium-desktop/renderer/reader/components/ReaderMenu/GoToPageSection").GoToPageSection;
let restoreDom: () => void;
let host: HTMLElement;
let root: Root;
const originalFocusEvent = Object.getOwnPropertyDescriptor(globalThis, "FocusEvent");
const goToLocator = jest.fn();
const handleLinkClick = jest.fn();

beforeAll(async () => {
    await setLocale("en");
    restoreDom = installLibraryDom();
    Object.defineProperty(globalThis, "FocusEvent", { configurable: true, value: window.FocusEvent });
    host = document.createElement("main");
    document.body.append(host);
    ({ GoToPageSection } = jest.requireActual<{ GoToPageSection: typeof GoToPageSection }>(
        "readium-desktop/renderer/reader/components/ReaderMenu/GoToPageSection"));
});

beforeEach(() => {
    root = jest.requireActual<typeof import("react-dom/client")>("react-dom/client").createRoot(host);
});

afterEach(async () => {
    await React.act(async () => root?.unmount());
    jest.useRealTimers();
    jest.clearAllMocks();
});
afterAll(() => {
    if (originalFocusEvent) Object.defineProperty(globalThis, "FocusEvent", originalFocusEvent);
    else Reflect.deleteProperty(globalThis, "FocusEvent");
    restoreDom();
});

async function render(r2Publication: object, isPdf: boolean, totalPages = 0) {
    const store = createStore(() => ({
        reader: { info: { r2Publication } }, i18n: { locale: "en" },
    }));
    await React.act(async () => root.render(
        <Provider store={store}>
            <TranslatorContext.Provider value={translator}>
                <GoToPageSection isPdf={isPdf} isDivina={false} isAudiobook={false}
                    currentLocation={{ ...locatorInitialState, locator: { href: isPdf ? "1" : "cover.xhtml", locations: {} } }}
                    totalPages={totalPages} pdfNumberOfPages={totalPages} pdfToc={[]}
                    goToLocator={goToLocator} handleLinkClick={handleLinkClick}
                    goToPdfAnnotation={jest.fn()} focusMainAreaLandmarkAndCloseMenu={jest.fn()} />
            </TranslatorContext.Provider>
        </Provider>,
    ));
}

async function submitPage(value: string) {
    const input = host.querySelector("input");
    await React.act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await React.act(async () => host.querySelector<HTMLButtonElement>("form > button").click());
}

test.skip("TODO #4327: PDF suggestions and validation follow the live page count even with stale metadata and EPUB labels", async () => {
    // React Aria schedules delayed cleanup for its live listbox announcements.
    jest.useFakeTimers({ doNotFake: ["nextTick", "queueMicrotask", "setImmediate"] });
    const publication = {
        Metadata: { NumberOfPages: 2, Rendition: { Layout: "fixed" } },
        PageList: [{ Title: "Preface", Href: "preface.xhtml" }], Spine: [{ Href: "book.pdf" }],
    };
    await render(publication, true);
    expect(host.textContent).toContain("Current page: 1/2");
    await render(publication, true, 4);
    expect(host.textContent).toContain("Current page: 1/4");
    const input = host.querySelector("input");
    await React.act(async () => {
        input.focus();
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(Array.from(document.querySelectorAll("[role=option]"), item => item.textContent)).toEqual(["1", "2", "3", "4"]);
    await React.act(async () => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await submitPage("4");
    expect(goToLocator.mock.calls).toEqual([[{ href: "4", locations: { progression: 1 } }, true]]);
    await render(publication, true, 3);
    await submitPage("4");
    expect(host.querySelector("[role=alert]").textContent).toContain("Page break does not exist");
    expect(goToLocator).toHaveBeenCalledTimes(1);
    expect(handleLinkClick).not.toHaveBeenCalled();
});

test.skip("TODO #4325: fixed-layout navigation waits for a usable spine when there is no page list", async () => {
    const publication = { Metadata: { Rendition: { Layout: "fixed" } }, PageList: [] as object[] };
    await render(publication, false);
    expect(host.querySelector("form")).toBeNull();
    await render({ ...publication, Spine: [{ Href: "cover.xhtml" }, { Href: "chapter.xhtml" }] }, false);
    expect(host.textContent).toContain("Current page: 1/2");
    await submitPage("2");
    expect(handleLinkClick.mock.calls).toEqual([[undefined, "chapter.xhtml", true]]);
    expect(goToLocator).not.toHaveBeenCalled();
});
