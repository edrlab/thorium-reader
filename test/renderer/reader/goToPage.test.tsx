import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";
import type { Publication } from "@r2-shared-js/models/publication";
import { GoToPageSection } from "readium-desktop/renderer/reader/components/ReaderMenu/GoToPageSection";
import { getPageNavigationSource } from "readium-desktop/renderer/reader/components/ReaderMenu/pageNavigation";

jest.mock("readium-desktop/renderer/assets/styles/components/popoverDialog.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/inputs.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/components/SVG", () => (): null => null);
jest.mock("readium-desktop/renderer/common/hooks/useReaderConfig", () => ({ useReaderConfig: () => "full" }));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({ useSelector: () => mockPublication }));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({
    useTranslator: () => [(key: string, data?: { current: string; total: string }) => data ? data.current + "/" + data.total : key],
}));
jest.mock("readium-desktop/renderer/common/components/ComboBox", () => ({
    ComboBox: ({ inputId, refInputEl, defaultItems, defaultSelectedKey }: {
        inputId: string; refInputEl: React.Ref<HTMLInputElement>;
        defaultItems: Array<{ id: number; name: string }>; defaultSelectedKey: number;
    }) => <input id={inputId} ref={refInputEl} defaultValue={defaultItems.find(item => item.id === defaultSelectedKey)?.name} />,
}));

const dom = new JSDOM("<!doctype html><body><main></main></body>");
const globals = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
    for (const [key, value] of Object.entries({
        window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
});
afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

const format = { isDivina: false, isAudiobook: false, isPdf: false };
const fixed = { Metadata: { Rendition: { Layout: "fixed" } }, Spine: [{ Href: "a.xhtml" }, { Href: "b.xhtml" }] };
let mockPublication: Publication;

test.each([
    { list: undefined, current: "1", target: "2", href: "b.xhtml" },
    { list: [], current: "1", target: "2", href: "b.xhtml" },
    { list: [{ Href: "a.xhtml" }], current: "1", target: "2", href: "b.xhtml" },
    { list: [{ Title: "iv", Href: "a.xhtml#cover" }, { Title: "12", Href: "b.xhtml#body" }],
        current: "iv", target: "12", href: "b.xhtml#body" },
])("fixed layout resolves the current and destination page for $list", ({ list, current, target, href }) => {
    mockPublication = { ...fixed, PageList: list } as unknown as Publication;
    const handleLinkClick = jest.fn();
    const props = {
        ...format, handleLinkClick, currentLocation: { locator: { href: "a.xhtml" }, epubPageID: "cover" },
    } as unknown as React.ComponentProps<typeof GoToPageSection>;
    const root = createRoot(document.querySelector("main"));
    try {
        React.act(() => root.render(<GoToPageSection {...props} />));
        const input = document.querySelector<HTMLInputElement>("#reader-menu-tab-gotopage-input");
        expect(input.value).toBe(current);
        expect(document.querySelector("label").textContent).toBe(current + "/2");
        input.value = "99";
        React.act(() => input.form.requestSubmit());
        expect(handleLinkClick).not.toHaveBeenCalled();
        expect(document.querySelector("[role=alert]")).toBeTruthy();
        input.value = target;
        React.act(() => input.form.requestSubmit());
        expect(handleLinkClick).toHaveBeenCalledWith(undefined, href, true);
        expect(document.querySelector("[role=alert]")).toBeFalsy();
    } finally {
        React.act(() => root.unmount());
    }
});

test("the shortcut has no target on non-paginated or unsupported publications and keeps the PDF route", () => {
    const reflowable = { Spine: fixed.Spine, PageList: [] } as unknown as Publication;
    const publication = fixed as unknown as Publication;
    expect(getPageNavigationSource(reflowable, format)).toBeUndefined();
    expect(getPageNavigationSource(publication, { ...format, isDivina: true })).toBeUndefined();
    expect(getPageNavigationSource(publication, { ...format, isAudiobook: true })).toBeUndefined();
    expect(getPageNavigationSource(publication, { ...format, isPdf: true })).toBe("pdf");
});
