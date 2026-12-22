import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { createMemoryHistory } from "history";
import { setLocale, translate } from "readium-desktop/common/services/translator";
import type { PublicationView } from "readium-desktop/common/views/publication";
import { DisplayType } from "readium-desktop/renderer/library/routing";
import { TableView } from "readium-desktop/renderer/library/components/searchResult/AllPublicationPage";

jest.mock("readium-desktop/renderer/library/routing", () => ({ DisplayType: { Grid: "grid", List: "list" } }));
jest.mock("readium-desktop/renderer/library/apiAction", () => ({}));
jest.mock("readium-desktop/renderer/library/apiSubscribe", () => ({}));
jest.mock("readium-desktop/renderer/library/components/layout/LibraryLayout", () => ({}));
jest.mock("readium-desktop/renderer/library/components/catalog/AboutThoriumButton", () => () => <></>);
jest.mock("readium-desktop/renderer/library/components/catalog/Header", () => ({}));
jest.mock("readium-desktop/renderer/library/components/publication/menu/CatalogMenu", () => () => <></>);
jest.mock("readium-desktop/renderer/library/components/publication/PublicationCard", () => ({}));
jest.mock("readium-desktop/renderer/common/components/menu/Menu", () => () => <></>);
jest.mock("readium-desktop/renderer/common/components/Select", () => ({ Select: () => <></> }));
jest.mock("readium-desktop/renderer/common/components/ComboBox", () => ({ ComboBox: () => <></> }));
jest.mock("readium-desktop/renderer/common/components/SVG", () => () => <></>);
jest.mock("readium-desktop/renderer/common/components/Tooltippy", () => ({ ToolTippy: () => <></> }));
jest.mock("readium-desktop/renderer/common/components/overlayHelpers", () => ({ PopoverArrow: () => <></> }));
jest.mock("dompurify", () => ({ sanitize: (value: string) => value }));
jest.mock("readium-desktop/renderer/common/components/hoc/translator", () => ({ withTranslator: (component: unknown) => component }));
jest.mock("readium-desktop/renderer/common/keyboard", () => ({
    registerKeyboardListener: jest.fn(), unregisterKeyboardListener: jest.fn(), ensureKeyboardListenerIsInstalled: jest.fn(),
}));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({
    useSelector: (select: (state: unknown) => unknown) => select({ i18n: { locale: "en" }, keyboard: { shortcuts: {} } }),
}));
jest.mock("readium-desktop/renderer/assets/styles/components/allPublicationsPage.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/annotations.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/dropdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/inputs.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/publications.scss", () => ({}));

const dom = new JSDOM("<!doctype html><body><main></main></body>", { pretendToBeVisual: true });
const globals = new Map<string, PropertyDescriptor | undefined>();
beforeAll(async () => {
    await setLocale("en");
    for (const [key, value] of Object.entries({
        window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
        HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, Element: dom.window.Element,
        SVGElement: dom.window.SVGElement, HTMLButtonElement: dom.window.HTMLButtonElement,
        HTMLInputElement: dom.window.HTMLInputElement, getComputedStyle: dom.window.getComputedStyle,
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

test("covers target their own title even when identical titles change order or a file is missing", async () => {
    const root = createRoot(document.querySelector("main"));
    const openReader = jest.fn();
    const books = ["first", "second"].map((identifier, index): PublicationView => ({
        identifier, documentTitle: "Même livre", publicationTitle: { fr: "Même livre", en: "Same book" },
        publicationSubTitle: "", readingFinished: false, isOpenable: index === 0, authorsLangString: [], tags: [],
        cover: index === 0 ? { thumbnailUrl: "cover.jpg" } : undefined,
    }));
    const render = (publicationViews: PublicationView[]) => React.act(async () => root.render(
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <TableView publicationViews={publicationViews} displayType={DisplayType.List} openReader={openReader}
                __={translate} focusInputRef={React.createRef()} location={createMemoryHistory().location}
                displayPublicationInfo={jest.fn()} accessibilitySupportEnabled={false} tags={[]} setLibraryViewSettings={jest.fn()} />
        </MemoryRouter>,
    ));
    try {
        for (const entries of [books, [...books].reverse()]) {
            await render(entries);
            const rows = document.querySelectorAll<HTMLTableRowElement>("tbody tr");
            expect(rows).toHaveLength(2);
            for (const [i, row] of Array.from(rows).entries()) {
                const book = entries[entries.length - 1 - i];
                const cover = row.cells[0].querySelector("img");
                const title = row.cells[1].querySelector("button");
                expect(cover.alt).toBe(book.cover ? "Same book (cover image)" : "");
                expect(row.cells[0].querySelector("button, a, [tabindex]")).toBeNull();
                expect(cover.closest("label").control).toBe(title);
                expect(title.tabIndex).toBe(0);
                expect(title.textContent).toBe("Same book");
                expect(title.getAttribute("aria-label")).toBe(title.textContent);
                const description = document.getElementById(title.getAttribute("aria-describedby"));
                expect(description?.textContent).toBe(book.isOpenable ? undefined : "Missing files");
                openReader.mockClear();
                cover.click();
                expect(openReader).toHaveBeenCalledTimes(1);
                expect(openReader).toHaveBeenCalledWith(book.identifier);
            }
        }
    } finally {
        await React.act(async () => root.unmount());
    }
});

test("sorting a paginated table preserves cover and missing file descriptions on the correct row", async () => {
    const root = createRoot(document.querySelector("main"));
    const openReader = jest.fn();
    const books = Array.from({ length: 52 }, (_, index): PublicationView => {
        const title = "Volume " + String(index + 1).padStart(2, "0");
        return {
            identifier: "id-" + index, documentTitle: title, publicationTitle: title,
            publicationSubTitle: "", readingFinished: false, authorsLangString: [], tags: [],
            isOpenable: index !== 51, cover: index === 51 ? { thumbnailUrl: "unavailable.jpg" } : undefined,
        };
    });
    try {
        await React.act(async () => root.render(
            <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <TableView publicationViews={books} displayType={DisplayType.List} openReader={openReader}
                    __={translate} focusInputRef={React.createRef()} location={createMemoryHistory().location}
                    displayPublicationInfo={jest.fn()} accessibilitySupportEnabled={false} tags={[]} setLibraryViewSettings={jest.fn()} />
            </MemoryRouter>,
        ));
        const page = document.querySelector<HTMLSelectElement>("#pageSelect");
        const next = document.querySelector<HTMLButtonElement>('button[aria-label="Next"]');
        const titleSort = document.querySelector<HTMLButtonElement>('th button[aria-label="Title (unsorted)"]');
        titleSort.focus();
        await React.act(async () => titleSort.click());
        expect(document.activeElement).toBe(titleSort);
        expect(titleSort.closest("th").getAttribute("aria-sort")).toBe("ascending");
        expect(titleSort.getAttribute("aria-label")).toBe("Title (ascending)");
        expect(page.getAttribute("aria-label")).toBe("Current page: 1/2");
        expect(document.querySelectorAll("tbody tr")).toHaveLength(50);
        expect(document.querySelector("tbody img").getAttribute("alt")).toBe("");
        await React.act(async () => next.click());
        expect(page.getAttribute("aria-label")).toBe("Current page: 2/2");
        expect(next.disabled).toBe(true);
        expect(document.querySelectorAll("tbody tr")).toHaveLength(2);
        for (const direction of ["ascending", "descending"]) {
            if (direction === "descending") {
                await React.act(async () => titleSort.click());
                expect(page.getAttribute("aria-label")).toBe("Current page: 1/2");
                expect(next.disabled).toBe(false);
            }
            expect(titleSort.closest("th").getAttribute("aria-sort")).toBe(direction);
            const missing = document.querySelector<HTMLButtonElement>('tbody button[aria-label="Volume 52"]');
            const cover = document.querySelector<HTMLImageElement>('tbody img[alt="Volume 52 (cover image)"]');
            expect(cover.closest("label").control).toBe(missing);
            expect(document.getElementById(missing.getAttribute("aria-describedby")).textContent).toBe("Missing files");
            expect(missing.getAttribute("aria-description")).toBeNull();
            cover.click();
            expect(openReader).toHaveBeenLastCalledWith("id-51");
        }
    } finally {
        await React.act(async () => root.unmount());
    }
});
