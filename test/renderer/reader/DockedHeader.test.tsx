/* eslint-disable @typescript-eslint/no-require-imports -- DOM-dependent modules must load after JSDOM globals. */
import * as React from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import type { Root } from "react-dom/client";
import type { Selection } from "react-aria-components";
import { locatorInitialState } from "readium-desktop/common/redux/states/locatorInitialState";

jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/popoverDialog.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/combobox.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/dropdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/filter3-icon.svg", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/sort-icon.svg", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/close-icon.svg", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/dockleft-icon.svg", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/dockright-icon.svg", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/dockmodal-icon.svg", () => ({}));
jest.mock("readium-desktop/renderer/assets/icons/chevron-down.svg", () => ({}));
jest.mock("readium-desktop/renderer/common/components/SVG", () => ({ __esModule: true, default: () => <span /> }));
jest.mock("readium-desktop/renderer/common/hooks/useReaderConfig", () => ({
    useSaveReaderConfig: () => () => {},
    useSaveReaderConfigDebounced: () => jest.fn(),
    useReaderConfig: (key: keyof typeof mockConfig) => mockConfig[key],
}));
jest.mock("readium-desktop/renderer/common/analytics", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/switch.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({
    useTranslator: () => [(key: string, values?: { count: number }) =>
        key === "reader.picker.search.founds" ? `${values.count} results` : key],
}));
jest.mock("readium-desktop/renderer/common/components/ComboBox", () => ({
    ComboBoxItem: require("react-aria-components").ListBoxItem,
}));
jest.mock("readium-desktop/renderer/assets/styles/reader-app.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/settings.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/annotations.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/bookmarks.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({
    useSelector: (select: (state: typeof mockState) => unknown) => select(mockState),
}));
jest.mock("readium-desktop/renderer/common/hooks/useDispatch", () => ({ useDispatch: () => jest.fn() }));
jest.mock("readium-desktop/common/redux/actions", () => ({}));
jest.mock("readium-desktop/renderer/reader/redux/actions", () => ({}));
jest.mock("readium-desktop/renderer/reader/pdf/driver", () => ({
    createOrGetPdfEventBus: () => ({ dispatch: mockPdfDispatch }),
}));
jest.mock("readium-desktop/renderer/reader/components/ReaderMenuSearch", () => ({}));
jest.mock("readium-desktop/renderer/reader/components/ReaderMenu/BookmarkList", () => ({ BookmarkList: () => <></> }));
jest.mock("readium-desktop/renderer/reader/components/ReaderMenu/AnnotationList", () => ({ AnnotationList: () => <></> }));
jest.mock("readium-desktop/renderer/reader/components/ReaderMenu/GoToPageSection", () => ({ GoToPageSection: () => <></> }));

const mockPdfDispatch = jest.fn();
const mockConfig = { readerDockingMode: "full", readerMenuSection: "tab-landmark", readerSettingsSection: "tab-text" };
const mockState = {
    reader: { config: mockConfig, allowCustomConfig: { state: true }, info: { r2Publication: {
        TOC: [{ Title: "Part", Children: [
            { Title: "Chapter", Href: "chapter.xhtml" },
            { Title: "Details", Href: "chapter.xhtml#d%C3%A9tail" },
        ] }],
    } } },
    search: { enable: false, textSearch: "" },
};

let DockedHeader: typeof import("readium-desktop/renderer/reader/components/DockedHeader").DockedHeader;
let root: Root;
let host: HTMLDivElement;
let dom: JSDOM;
const globals = new Map<string, PropertyDescriptor | undefined>();

beforeAll(() => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost" });
    for (const key of [
        "window",
        "document",
        "navigator",
        "HTMLElement",
        "Element",
        "Node",
        "NodeFilter",
        "HTMLInputElement",
        "HTMLButtonElement",
        "HTMLTextAreaElement",
        "HTMLAnchorElement",
        "SVGElement",
        "MutationObserver",
        "CustomEvent",
        "Event",
        "KeyboardEvent",
        "MouseEvent",
        "getComputedStyle",
        "requestAnimationFrame",
        "cancelAnimationFrame",
    ]) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, {
            configurable: true,
            writable: true,
            value: dom.window[key as keyof Window],
        });
    }
    const extraGlobals = {
        IS_REACT_ACT_ENVIRONMENT: true,
        CSS: { escape: require("css.escape") as (value: string) => string },
        ResizeObserver: class {
            observe() {}
            unobserve() {}
            disconnect() {}
        },
        HTMLSelectElement: dom.window.HTMLSelectElement,
        HTMLFieldSetElement: dom.window.HTMLFieldSetElement,
        HTMLIFrameElement: dom.window.HTMLIFrameElement,
        DocumentFragment: dom.window.DocumentFragment,
    };
    for (const [key, value] of Object.entries(extraGlobals)) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
});

beforeEach(() => {
    ({ DockedHeader } = require("readium-desktop/renderer/reader/components/DockedHeader"));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = (require("react-dom/client") as typeof import("react-dom/client")).createRoot(host);
});

afterEach(async () => {
    await React.act(async () => root.unmount());
    host.remove();
});

afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 50));

async function click(element: Element) {
    await React.act(async () => {
        element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
        element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    });
    await React.act(settle);
}

async function escape() {
    await React.act(async () => {
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await React.act(settle);
}

const options = [
    { id: 1, value: "tab-toc", name: "Table of contents", disabled: false, svg: {} },
    { id: 2, value: "tab-bookmark", name: "Bookmarks", disabled: false, svg: {} },
];

function ReaderPanel({ panel }: { panel: "menu" | "settings" }) {
    const [section, setSection] = React.useState("tab-toc");
    const trigger = React.useRef<HTMLButtonElement>(null);
    return (
        <>
            <button>Reader toolbar</button>
            <DockedHeader
                dockedMode
                dockingMode="right"
                isEpub
                panel={panel}
                setSection={setSection}
                dockedModeRef={trigger}
                options={options}
                optionSelected={options.find((option) => option.value === section)!.id}
                section={section}
            />
            <section
                tabIndex={-1}
                data-section={section}
                data-focus-id={panel === "menu" ? `reader-menu-${section}` : `readerSettings_tabs-${section}`}
            >
                <button>Section content</button>
            </section>
        </>
    );
}

async function press(key: string, code: string) {
    await React.act(async () => {
        const target = document.activeElement!;
        target.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true }));
        target.dispatchEvent(new KeyboardEvent("keyup", { key, code, bubbles: true, cancelable: true }));
    });
    await React.act(settle);
}

test.each(["menu", "settings"] as const)("%s dropdown restores focus after mouse selection", async (panel) => {
    await React.act(async () => root.render(<ReaderPanel panel={panel} />));
    const trigger = document.querySelector<HTMLButtonElement>("button[aria-haspopup=listbox]")!;
    await React.act(async () => trigger.focus());
    await click(trigger);
    await click(
        Array.from(document.querySelectorAll("[role=option]")).find((option) => option.textContent === "Bookmarks")!,
    );
    expect(document.querySelector("[data-section]")?.getAttribute("data-section")).toBe("tab-bookmark");
    expect(document.querySelector("[role=listbox]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
});

test.each(["menu", "settings"] as const)(
    "%s dropdown restores focus after Space selection and Escape",
    async (panel) => {
        await React.act(async () => root.render(<ReaderPanel panel={panel} />));
        const trigger = document.querySelector<HTMLButtonElement>("button[aria-haspopup=listbox]")!;
        await React.act(async () => trigger.focus());
        await press(" ", "Space");
        await press("ArrowDown", "ArrowDown");
        await press(" ", "Space");
        expect(document.querySelector("[data-section]")?.getAttribute("data-section")).toBe("tab-bookmark");
        expect(document.querySelector("[role=listbox]")).toBeNull();
        expect(document.activeElement).toBe(trigger);
        await press(" ", "Space");
        await escape();
        expect(document.activeElement).toBe(trigger);
        expect(document.querySelector("[data-section]")?.getAttribute("data-section")).toBe("tab-bookmark");
    },
);

test.each(["full", "right"])("unavailable navigation sections fall back to a named, focusable table of contents in %s mode", async mode => {
    const { ReaderMenu } = require("readium-desktop/renderer/reader/components/ReaderMenu/ReaderMenu") as
        typeof import("readium-desktop/renderer/reader/components/ReaderMenu/ReaderMenu");
    const { focusElement, getFocusTarget } = require("readium-desktop/renderer/common/focusTarget") as
        typeof import("readium-desktop/renderer/common/focusTarget");
    mockConfig.readerDockingMode = mode;
    await React.act(async () => root.render(<ReaderMenu
        isPdf={false} isAudiobook={false} isDivina={false} pdfNumberOfPages={0} pdfToc={[]}
        currentLocation={undefined} handleLinkClick={jest.fn()} goToLocator={jest.fn()}
        goToPdfAnnotation={jest.fn()} focusMainAreaLandmarkAndCloseMenu={jest.fn()}
    />));
    const panel = getFocusTarget("reader-menu-tab-toc");
    expect(panel.getAttribute("role")).toBe(mode === "full" ? "tabpanel" : "region");
    expect(panel.classList.contains("R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE")).toBe(false);
    await React.act(async () => focusElement(panel));
    expect(document.activeElement).toBe(panel);
    expect(Array.from(host.querySelectorAll("h1, h2, [role=heading]"), heading => [
        heading.getAttribute("aria-level") || heading.tagName.slice(1), heading.textContent,
    ])).toEqual([
        ["1", "reader.navigation.openTableOfContentsTitle"], ["2", "reader.marks.toc"],
        ["3", "Part"], ["4", "Chapter"], ["4", "Details"],
    ]);
    expect(host.querySelector('[role=region]:not([aria-label]):not([aria-labelledby])')).toBeNull();
    if (mode === "full") {
        expect(host.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe("reader.marks.toc");
    } else {
        expect(panel.getAttribute("aria-label")).toBe("reader.marks.toc");
        const trigger = host.querySelector("button[aria-haspopup=listbox]");
        await click(trigger);
        expect(Array.from(document.querySelectorAll("[role=option][aria-disabled=true]"), option => option.textContent))
            .toEqual(["reader.marks.landmarks", "reader.marks.goTo"]);
        await escape();
    }
});

test("TOC marks one matching link without focusing it or adding a tab stop to its parent heading", async () => {
    const { ReaderMenu } = require("readium-desktop/renderer/reader/components/ReaderMenu/ReaderMenu") as
        typeof import("readium-desktop/renderer/reader/components/ReaderMenu/ReaderMenu");
    const scroll = jest.fn<() => void>();
    dom.window.HTMLElement.prototype.scrollIntoView = scroll;
    const handleLinkClick = jest.fn();
    const renderLocation = (headings?: typeof locatorInitialState.headings) => React.act(async () => root.render(
        <ReaderMenu isPdf={false} isAudiobook={false} isDivina={false} pdfNumberOfPages={0} pdfToc={[]}
            currentLocation={{ ...locatorInitialState, locator: { href: "chapter.xhtml", locations: {} }, headings }}
            handleLinkClick={handleLinkClick} goToLocator={jest.fn()}
            goToPdfAnnotation={jest.fn()} focusMainAreaLandmarkAndCloseMenu={jest.fn()} />,
    ));
    mockConfig.readerDockingMode = "right";
    await renderLocation();
    const links = Array.from(host.querySelectorAll<HTMLElement>("[role=link]"));
    expect(links.map(link => [link.textContent, link.tabIndex])).toEqual([["Chapter", 0], ["Details", 0]]);
    expect(host.querySelector('[aria-level="3"] [tabindex]')).toBeNull();
    expect(host.querySelector("[aria-current=location]")).toBe(links[0]);
    await React.act(async () => links[0].focus());
    const headings = [{ id: "détail", txt: "Details", level: 2 }];
    await renderLocation(headings);
    await renderLocation([...headings]);
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(links[0]);
    expect(Array.from(host.querySelectorAll("[aria-current=location]"))).toEqual([links[1]]);
    await React.act(async () => links[1].focus());
    await press("Enter", "Enter");
    expect(handleLinkClick).toHaveBeenCalledTimes(1);
    expect(handleLinkClick).toHaveBeenCalledWith(expect.anything(), "chapter.xhtml#d%C3%A9tail", false);
});

test.each(["full", "right"])("PDF settings replace an unavailable text tab with Zoom in %s mode", async mode => {
    const { ReaderSettings } = require("readium-desktop/renderer/reader/components/ReaderSettings/ReaderSettings") as
        typeof import("readium-desktop/renderer/reader/components/ReaderSettings/ReaderSettings");
    mockConfig.readerDockingMode = mode;
    mockConfig.readerSettingsSection = "tab-text";
    const settings = <ReaderSettings isPdf isFXL={false} isDivina={false}
        pdfPlayerZoom="page-fit" pdfPlayerSpreadMode={2} disableRTLFlip={false} setDisableRTLFlip={jest.fn()}
        divinaReadingMode="single" divinaReadingModeSupported={[]} handleDivinaReadingMode={jest.fn()}
        fxlZoomPercent={0} zenMode={false} setZenModeAndFXLZoom={jest.fn()} />;
    await React.act(async () => root.render(settings));
    const panel = host.querySelector('[data-focus-id="readerSettings_tabs-tab-pdfzoom"]');
    expect(panel?.getAttribute("role")).toBe(mode === "full" ? "tabpanel" : "region");
    expect(panel?.classList.contains("R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE")).toBe(false);
    expect(Array.from(host.querySelectorAll("h1, h2"), heading => heading.textContent)).toEqual([
        "reader.navigation.settingsTitle", "reader.settings.pdfZoom.title",
    ]);
    expect(panel.querySelector("[role=radiogroup]")?.getAttribute("aria-label")).toBe("reader.settings.pdfZoom.title");
    mockConfig.readerSettingsSection = "tab-display";
    await React.act(async () => root.render(React.cloneElement(settings)));
    expect(host.querySelector("h2")?.textContent).toBe("reader.settings.display");
    expect(host.querySelectorAll('input[type="checkbox"], [role=checkbox]')).toHaveLength(1);
    const spread = host.querySelector<HTMLInputElement>("#spreadModeEvenCheckbox");
    expect(spread.checked).toBe(true);
    mockPdfDispatch.mockClear();
    await click(spread.labels[0]);
    expect(mockPdfDispatch).toHaveBeenCalledTimes(1);
    expect(mockPdfDispatch).toHaveBeenCalledWith("spreadModeEven", false);
});

test("Escape closes sort options, keeps the selected order and restores focus to its updated trigger", async () => {
    const { SortPopover } = require("readium-desktop/renderer/reader/components/ReaderMenu/SortPopover") as
        typeof import("readium-desktop/renderer/reader/components/ReaderMenu/SortPopover");
    function Sort() {
        const [open, setOpen] = React.useState(false);
        const [keys, setKeys] = React.useState<Selection>(new Set(["lastCreated"]));
        return <SortPopover isOpen={open} onOpenChange={setOpen} selectedKeys={keys} onSelectionChange={setKeys}
            buttonClass="sort" popoverClass="options" />;
    }
    await React.act(async () => root.render(<Sort />));
    const trigger = host.querySelector("button");
    await React.act(async () => trigger.focus());
    await press(" ", "Space");
    expect(document.querySelector("[role=option][aria-selected=true]")?.textContent).toBe("reader.annotations.sorting.lastcreated");
    await press("Home", "Home");
    await press(" ", "Space");
    expect(document.querySelector("[role=option][aria-selected=true]")?.textContent).toBe("reader.annotations.sorting.progression");
    await escape();
    expect(document.querySelector("[role=listbox]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(document.getElementById(trigger.getAttribute("aria-describedby"))?.textContent).toBe("reader.annotations.sorting.progression");
});

test("the card status distinguishes equal result counts, then stays silent when the filter dialog takes over", async () => {
    const { useCardFilters } = require("readium-desktop/renderer/reader/components/ReaderMenu/FilterPopover") as
        typeof import("readium-desktop/renderer/reader/components/ReaderMenu/FilterPopover");
    function Cards({ results = 2 }: { results?: number }) {
        const [tags, setTags] = React.useState<Selection>(new Set());
        const [creators, setCreators] = React.useState<Selection>(new Set());
        const [open, setOpen] = React.useState(false);
        const selected = (tags === "all" ? 1 : tags.size) + (creators === "all" ? 1 : creators.size);
        const cards = useCardFilters(selected ? results : 5, selected, open, setTags, setCreators);
        return <>
            {cards.status}
            <button onClick={event => cards.setTagFilter("Intro", event.currentTarget)}>Intro</button>
            <button onClick={event => cards.setTagFilter("Outro", event.currentTarget)}>Outro</button>
            <button onClick={event => cards.setCreatorFilter("Alice", event.currentTarget)}>Alice</button>
            <button onClick={() => setOpen(!open)}>Filter options</button>
        </>;
    }
    await React.act(async () => root.render(<Cards />));
    const status = host.querySelector("[role=status]");
    const buttons = host.querySelectorAll("button");
    expect(status.textContent).toBe("");
    await click(buttons[0]);
    expect(status.textContent).toBe("reader.annotations.filter.filterByTag: Intro. 2 results");
    await click(buttons[1]);
    expect(status.textContent).toBe("reader.annotations.filter.filterByTag: Outro. 2 results");
    await click(buttons[2]);
    expect(status.textContent).toBe("reader.annotations.filter.filterByCreator: Alice. 2 results");
    await React.act(async () => root.render(<Cards results={1} />));
    expect(status.textContent).toBe("");
    await React.act(async () => root.render(<Cards />));
    expect(status.textContent).toBe("");
    await click(buttons[2]);
    expect(status.textContent).toBe("reader.annotations.filter.filterByCreator: Alice. 2 results");
    await click(buttons[3]);
    expect(status.textContent).toBe("");
    await click(buttons[3]);
    expect(host.querySelector("[role=status]")).toBe(status);
    expect(status.textContent).toBe("");
});

test.each(["tag", "creator"])("a card %s filter hands off focus before removal only if the source still owns focus", async kind => {
    const { default: FilterPopover, useCardFilters } = require("readium-desktop/renderer/reader/components/ReaderMenu/FilterPopover") as
        typeof import("readium-desktop/renderer/reader/components/ReaderMenu/FilterPopover");
    function Card({ name, filters }: { name: string, filters: ReturnType<typeof useCardFilters> }) {
        const { createCardRef } = filters;
        const cardRef = React.useMemo(() => createCardRef(), [createCardRef]);
        const filter = kind === "tag" ? filters.setTagFilter : filters.setCreatorFilter;
        return <li ref={cardRef}><button onClick={event => filter("Intro", event.currentTarget)}>{name}</button></li>;
    }
    function Cards() {
        const [selected, setSelected] = React.useState<Selection>(new Set());
        const count = selected === "all" ? 1 : selected.size;
        const options = [{ name: "Intro" }];
        const cards = useCardFilters(count ? 6 : 7, count, false, setSelected, setSelected);
        return <>
            <FilterPopover triggerRef={cards.triggerRef} filterOpen={false} setFilterOpen={jest.fn()} nbOfFilters={count}
                colorSet={[]} colorArrayFilter={new Set()} setColorArrayFilter={jest.fn()}
                selectTagOption={options} tagArrayFilter={selected} setTagArrayFilter={setSelected}
                selectCreatorOptions={options} creatorArrayFilter={selected} setCreatorArrayFilter={setSelected} />
            {cards.status}
            <ol>
                {!count && <Card name="Sixth" filters={cards} />}
                <Card name="Seventh" filters={cards} />
            </ol>
        </>;
    }
    await React.act(async () => root.render(<Cards />));
    const [trigger, sixth, seventh] = Array.from(host.querySelectorAll("button"));
    const status = host.querySelector("[role=status]");
    const handoffs: { connected: boolean, status: string }[] = [];
    trigger.addEventListener("focus", () => handoffs.push({ connected: sixth.isConnected, status: status.textContent }));
    await React.act(async () => sixth.focus());
    await click(sixth);
    expect(handoffs).toEqual([{ connected: true, status: "" }]);
    expect(sixth.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-label")).toBe("reader.annotations.filter.filterOptions (1)");
    expect(trigger.title).toBe(trigger.getAttribute("aria-label"));
    expect(status.textContent).toContain("Intro. 6 results");
    const announcement = status.firstChild;
    await React.act(async () => seventh.focus());
    await click(seventh);
    expect(document.activeElement).toBe(seventh);
    expect(status.firstChild).toBe(announcement);

    await React.act(async () => root.render(<Cards key="redirected" />));
    const [, source, other] = Array.from(host.querySelectorAll("button"));
    await React.act(async () => {
        source.focus();
        source.click();
        other.focus();
    });
    expect(source.isConnected).toBe(false);
    expect(document.activeElement).toBe(other);
});

test("Escape dismisses the filter without clearing the selection or resetting its accessible count", async () => {
    const { default: FilterPopover } = require("readium-desktop/renderer/reader/components/ReaderMenu/FilterPopover") as
        typeof import("readium-desktop/renderer/reader/components/ReaderMenu/FilterPopover");
    function Filter() {
        const [open, setOpen] = React.useState(false);
        const [colors, setColors] = React.useState<Selection>(new Set());
        const colorSet = [{ name: "Yellow", hex: "#ff0" }, { name: "Green", hex: "#0f0" }];
        return <FilterPopover filterOpen={open} setFilterOpen={setOpen} nbOfFilters={colors === "all" ? colorSet.length : colors.size}
            colorSet={colorSet} colorArrayFilter={colors} setColorArrayFilter={setColors}
            selectTagOption={[]} tagArrayFilter={new Set()} setTagArrayFilter={jest.fn()}
            selectCreatorOptions={[]} creatorArrayFilter={new Set()} setCreatorArrayFilter={jest.fn()} />;
    }
    await React.act(async () => root.render(<Filter />));
    const trigger = host.querySelector("button");
    await React.act(async () => trigger.focus());
    await press(" ", "Space");
    const status = document.querySelector("[role=status]");
    expect(status?.textContent).toBe("reader.annotations.filter.filterOptions (0)");
    const yellow = document.querySelector<HTMLElement>("[role=row]");
    await React.act(async () => yellow.focus());
    await press(" ", "Space");
    expect(yellow.getAttribute("aria-selected")).toBe("true");
    expect(status.textContent).toBe("reader.annotations.filter.filterOptions (1)");
    await escape();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-label")).toBe("reader.annotations.filter.filterOptions (1)");
});

test.each(["tabpanel", "region"])("deletion in a %s skips disabled targets and falls back when the list empties", async role => {
    const { DeleteNoteDialog } = require("readium-desktop/renderer/reader/components/ReaderMenu/DeleteNoteDialog") as
        typeof import("readium-desktop/renderer/reader/components/ReaderMenu/DeleteNoteDialog");
    const removed = jest.fn();
    function Notes() {
        const [ids, setIds] = React.useState(["first", "second", "third"]);
        return <section role={role} aria-label="Annotations">
            <button id="options">Sort</button>
            <ol>
                {ids.map(id => <li key={id}>
                    <button id={id} disabled={id === "third"}>{id}</button>
                    <button id={id + "-edit"}>Edit</button>
                    <DeleteNoteDialog noteId={id} onDelete={() => {
                        removed(id);
                        setIds(previous => previous.filter(key => key !== id));
                    }} />
                </li>)}
            </ol>
        </section>;
    }
    await React.act(async () => root.render(<Notes />));
    const open = async (id: string) => {
        const trigger = host.querySelector<HTMLButtonElement>(`[aria-describedby="${id}"]`);
        await React.act(async () => trigger.focus());
        await press(" ", "Space");
        const dialog = document.querySelector("[role=dialog]");
        expect(dialog.getAttribute("aria-describedby")).toBe(id);
        const [cancel, confirm] = Array.from(dialog.querySelectorAll("button"));
        expect(document.activeElement).toBe(cancel);
        expect(cancel.textContent).toBe("dialog.cancel");
        return { trigger, confirm };
    };
    const { trigger } = await open("second");
    await escape();
    expect(removed).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    for (const [id, focus] of [["second", "third-edit"], ["third", "first"], ["first", "options"]]) {
        const { confirm } = await open(id);
        await click(confirm);
        expect(document.querySelector("[role=dialog]")).toBeNull();
        expect(document.activeElement?.id).toBe(focus);
    }
    expect(removed.mock.calls).toEqual([["second"], ["third"], ["first"]]);
});
