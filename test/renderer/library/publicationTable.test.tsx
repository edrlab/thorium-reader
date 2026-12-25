import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createMemoryHistory } from "history";
import { defaultKeyboardShortcuts } from "readium-desktop/common/keyboard";
import { setLocale, translate } from "readium-desktop/common/services/translator";
import type { PublicationView } from "readium-desktop/common/views/publication";
import { registerKeyboardListener } from "readium-desktop/renderer/common/keyboard";
import { useDialogFocusReturn } from "readium-desktop/renderer/common/hooks/useDialogFocusReturn";
import { DisplayType } from "readium-desktop/renderer/library/routing";

let createRoot: typeof import("react-dom/client").createRoot;
let MemoryRouter: typeof import("react-router-dom").MemoryRouter;
let TableView: typeof import("readium-desktop/renderer/library/components/searchResult/AllPublicationPage").TableView;
const mockPageShortcuts = defaultKeyboardShortcuts;

jest.mock("readium-desktop/renderer/library/routing", () => ({ DisplayType: { Grid: "grid", List: "list" } }));
jest.mock("readium-desktop/renderer/library/apiAction", () => ({}));
jest.mock("readium-desktop/renderer/library/apiSubscribe", () => ({}));
jest.mock("readium-desktop/renderer/library/components/layout/LibraryLayout", () => ({}));
jest.mock("readium-desktop/renderer/library/components/catalog/AboutThoriumButton", () => () => <></>);
jest.mock("readium-desktop/renderer/library/components/catalog/Header", () => ({}));
jest.mock("readium-desktop/renderer/library/components/publication/menu/CatalogMenu", () => () => <></>);
jest.mock("readium-desktop/renderer/library/components/publication/PublicationCard", () => ({}));
jest.mock("readium-desktop/renderer/common/components/menu/Menu", () =>
    ({ label }: { label: string }) => <button aria-label={label} />);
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
    useSelector: (select: (state: unknown) => unknown) => select({ i18n: { locale: "en" }, keyboard: { shortcuts: mockPageShortcuts } }),
}));
jest.mock("readium-desktop/renderer/assets/styles/components/allPublicationsPage.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/alert.modals.scss", () => ({}));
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
        NodeFilter: dom.window.NodeFilter, MutationObserver: dom.window.MutationObserver,
        HTMLSelectElement: dom.window.HTMLSelectElement, HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
        HTMLAnchorElement: dom.window.HTMLAnchorElement, HTMLIFrameElement: dom.window.HTMLIFrameElement,
        Event: dom.window.Event, MouseEvent: dom.window.MouseEvent, KeyboardEvent: dom.window.KeyboardEvent,
        CustomEvent: dom.window.CustomEvent, DocumentFragment: dom.window.DocumentFragment,
        requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame,
        CSS: { escape: jest.requireActual("css.escape") },
        ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    })) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    // Both React's input event handling and React Aria need the browser environment at import time.
    ({ createRoot } = await import("react-dom/client"));
    ({ MemoryRouter } = await import("react-router-dom"));
    ({ TableView } = await import("readium-desktop/renderer/library/components/searchResult/AllPublicationPage"));
});
afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

function createPublicationTable(accessibilitySupportEnabled = false) {
    const root = createRoot(document.querySelector("main"));
    const openReader = jest.fn();
    const render = (publicationViews: PublicationView[]) => React.act(async () => root.render(
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <TableView publicationViews={publicationViews} displayType={DisplayType.List} openReader={openReader}
                __={translate} focusInputRef={React.createRef()} location={createMemoryHistory().location}
                displayPublicationInfo={jest.fn()} accessibilitySupportEnabled={accessibilitySupportEnabled} tags={[]} setLibraryViewSettings={jest.fn()} />
        </MemoryRouter>,
    ));
    return { root, openReader, render };
}

test.each([true, false])("column searches keep filters and rows in sync with accessibility support %s", async enabled => {
    const { root, render } = createPublicationTable(enabled);
    const books = ["Ocean", "Mountain"].map((tag): PublicationView => ({
        identifier: tag, documentTitle: tag, publicationTitle: tag, publicationSubTitle: "",
        readingFinished: false, isOpenable: true, authorsLangString: [], tags: [tag],
    }));
    try {
        await render(books);
        jest.useFakeTimers();
        await React.act(async () => document.getElementById("setShowColumnFiltersCheckbox").click());
        const search = document.querySelector<HTMLInputElement>('input[aria-label="Search (Tags)"]');
        const submit = document.querySelector<HTMLButtonElement>('button[aria-label="Search (Tags)"]');
        const setQuery = (text: string) => React.act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, text);
            search.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await setQuery("  Ocean  ");
        await React.act(async () => { await jest.advanceTimersByTimeAsync(500); });
        if (enabled) {
            expect(document.querySelectorAll("tbody tr")).toHaveLength(2);
            await React.act(async () => submit.click());
        } else {
            expect(submit).toBeNull();
        }
        expect(document.querySelector("tbody th").textContent).toBe("Ocean");
        expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
        expect(document.querySelector('button[aria-label="Remove filter (Tags: Ocean)"]')).not.toBeNull();
        await setQuery("Mountain");
        await React.act(async () => {
            search.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
        });
        expect(document.querySelector("tbody th").textContent).toBe("Mountain");
        const chips = document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove filter"]');
        expect(chips).toHaveLength(1);
        expect(chips[0].getAttribute("aria-label")).toBe("Remove filter (Tags: Mountain)");
        await React.act(async () => chips[0].click());
        await React.act(async () => { await jest.advanceTimersByTimeAsync(500); });
        expect(search.value).toBe("");
        expect(document.querySelectorAll("tbody tr")).toHaveLength(2);
        expect(document.querySelector('button[aria-label^="Remove filter"]')).toBeNull();
    } finally {
        jest.useRealTimers();
        await React.act(async () => root.unmount());
    }
});

test("a library refresh keeps the missing-file alert and its return focus with the original publication", async () => {
    const { root, render } = createPublicationTable();
    const books = ["First", "Second"].map((title): PublicationView => ({
        identifier: title, documentTitle: title, publicationTitle: title, publicationSubTitle: "",
        readingFinished: false, isOpenable: false, authorsLangString: [], tags: [],
    }));
    try {
        await render(books);
        const title = document.querySelector<HTMLButtonElement>('tbody button[aria-label="Second"]');
        await React.act(async () => title.click());
        const dialog = document.querySelector('[role="alertdialog"]');
        expect(dialog.querySelector("bdi").textContent).toBe("Second");

        await render([...books].reverse());
        expect(document.querySelector('[role="alertdialog"]')).toBe(dialog);
        expect(dialog.querySelector("bdi").textContent).toBe("Second");
        expect(document.activeElement).toBe(dialog.querySelector("button"));
        await React.act(async () => dialog.querySelector("button").click());
        await React.act(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        expect(document.querySelector('[role="alertdialog"]')).toBeNull();
        expect(document.activeElement).toBe(title);
        expect(title.textContent).toBe("Second");
    } finally {
        await React.act(async () => root.unmount());
    }
});

test("covers target their own title even when identical titles change order or a file is missing", async () => {
    const { root, openReader, render } = createPublicationTable();
    const books = ["first", "second"].map((identifier, index): PublicationView => ({
        identifier, documentTitle: "Même livre", publicationTitle: { fr: "Même livre", en: "Same book" },
        publicationSubTitle: "", readingFinished: false, isOpenable: index === 0, authorsLangString: [], tags: [],
        cover: index === 0 ? { thumbnailUrl: "cover.jpg" } : undefined,
    }));
    try {
        for (const entries of [books, [...books].reverse()]) {
            await render(entries);
            const rows = document.querySelectorAll<HTMLTableRowElement>("tbody tr");
            expect(rows).toHaveLength(2);
            for (const [i, row] of Array.from(rows).entries()) {
                const book = entries[entries.length - 1 - i];
                const cover = row.cells[0].querySelector("img");
                const title = row.cells[1].querySelector("button");
                expect(row.querySelectorAll('th[scope="row"]')).toHaveLength(1);
                expect(row.cells[1].tagName).toBe("TH");
                expect(row.cells[1].getAttribute("role")).toBe("rowheader");
                expect(row.cells[1].lang).toBe("en");
                expect(cover.alt).toBe(book.cover ? "Same book (cover image)" : "");
                expect(row.cells[0].querySelector("button, a, [tabindex]")).toBeNull();
                expect(cover.closest("label").control).toBe(title);
                expect(title.tabIndex).toBe(0);
                expect(title.textContent).toBe("Same book");
                expect(title.lang).toBe("en");
                expect(title.dir).toBe("auto");
                expect(title.getAttribute("aria-label")).toBe(title.textContent);
                expect(title.getAttribute("aria-description")).toBe(book.isOpenable ? "Read" : null);
                expect(row.querySelector("button[aria-label=\"Actions (Same book)\"]")).not.toBeNull();
                const description = document.getElementById(title.getAttribute("aria-describedby"));
                expect(description?.textContent).toBe(book.isOpenable ? undefined : "Missing files");
                openReader.mockClear();
                await React.act(async () => cover.click());
                if (book.isOpenable) {
                    expect(openReader).toHaveBeenCalledTimes(1);
                    expect(openReader).toHaveBeenCalledWith(book.identifier);
                } else {
                    expect(openReader).not.toHaveBeenCalled();
                    expect(title.getAttribute("aria-haspopup")).toBe("dialog");
                    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]');
                    expect(document.getElementById(dialog.getAttribute("aria-labelledby")).textContent).toBe("Missing files");
                    const details = document.getElementById(dialog.getAttribute("aria-describedby"));
                    expect(details.querySelector("bdi[lang=en]").textContent).toBe("Same book");
                    expect(details.textContent).toContain(translate("catalog.missingUnavailableDescription"));
                    expect(document.activeElement).toBe(dialog.querySelector("button"));
                    await React.act(async () => {
                        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {
                            key: "Escape", bubbles: true, cancelable: true,
                        }));
                    });
                    await React.act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
                    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
                    expect(document.activeElement).toBe(title);
                }
            }
        }
    } finally {
        await React.act(async () => root.unmount());
    }
});

test("page shortcuts leave an open alert on the middle page and resume after dismissal", async () => {
    const { root, render } = createPublicationTable();
    const books = Array.from({ length: 101 }, (_, index): PublicationView => ({
        identifier: "id-" + index, documentTitle: "Volume " + index, publicationTitle: "Volume " + index,
        publicationSubTitle: "", readingFinished: false, isOpenable: false, authorsLangString: [], tags: [],
    }));
    try {
        jest.mocked(registerKeyboardListener).mockClear();
        await render(books);
        const shortcuts = () => jest.mocked(registerKeyboardListener).mock.calls.slice(-4);
        const nextPage = () => shortcuts().find(([up, shortcut]) =>
            up && shortcut === mockPageShortcuts.NavigateNextLibraryPage)[2]();
        await React.act(async () => nextPage());
        const page = document.querySelector("#pageSelect");
        expect(page.getAttribute("aria-label")).toBe("Current page: 2/3");
        const title = document.querySelector<HTMLButtonElement>('tbody button[aria-haspopup="dialog"]');
        expect(title.hasAttribute("lang")).toBe(false);
        expect(title.closest("th").hasAttribute("lang")).toBe(false);
        await React.act(async () => title.click());
        const dialog = document.querySelector('[role="alertdialog"]');
        expect(shortcuts()).toHaveLength(4);
        for (const [, , navigate] of shortcuts()) {
            await React.act(async () => navigate());
            expect(page.getAttribute("aria-label")).toBe("Current page: 2/3");
            expect(document.querySelector('[role="alertdialog"]')).toBe(dialog);
            expect(document.activeElement).toBe(dialog.querySelector("button"));
        }
        await React.act(async () => dialog.querySelector("button").click());
        await React.act(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        expect(document.activeElement).toBe(title);
        await React.act(async () => nextPage());
        expect(page.getAttribute("aria-label")).toBe("Current page: 3/3");
    } finally {
        await React.act(async () => root.unmount());
    }
});

test("rapid dismissals restore a lost trigger immediately but preserve a deliberate focus change", async () => {
    const root = createRoot(document.querySelector("main"));
    function DialogHost({ open }: { open: boolean }) {
        const trigger = useDialogFocusReturn(open);
        return <>
            <button ref={trigger}>Open</button>
            <button>Other</button>
            {open && <button autoFocus>Cancel</button>}
        </>;
    }
    const render = (open: boolean) => React.act(async () => root.render(<DialogHost open={open} />));
    try {
        for (const redirect of [false, false, true]) {
            await render(true);
            const [trigger, other, cancel] = Array.from(document.querySelectorAll("main button"));
            expect(document.activeElement).toBe(cancel);
            if (redirect) (other as HTMLButtonElement).focus();
            await render(false);
            expect(document.activeElement).toBe(redirect ? other : trigger);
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
        expect(titleSort.closest("th").getAttribute("aria-label")).toBe("Title");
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
            expect(missing.closest('th[scope="row"]').parentElement).toBe(cover.closest("tr"));
            expect(missing.closest("th").cellIndex).toBe(titleSort.closest("th").cellIndex);
            expect(cover.closest("label").control).toBe(missing);
            expect(document.getElementById(missing.getAttribute("aria-describedby")).textContent).toBe("Missing files");
            expect(missing.getAttribute("aria-description")).toBeNull();
            await React.act(async () => {
                missing.focus();
                missing.click();
            });
            expect(openReader).not.toHaveBeenCalled();
            const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]');
            expect(dialog.querySelector("bdi").textContent).toBe("Volume 52");
            await React.act(async () => dialog.querySelector("button").click());
            await React.act(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
            expect(dialog.isConnected).toBe(false);
            expect(document.activeElement).toBe(missing);
        }
    } finally {
        await React.act(async () => root.unmount());
    }
});
