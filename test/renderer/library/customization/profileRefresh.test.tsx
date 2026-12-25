import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import type { Root } from "react-dom/client";
import { profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import { customizationActions } from "readium-desktop/common/redux/actions";

jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn(), off: jest.fn(), send: jest.fn() } }));
jest.mock("nanoid", () => ({ nanoid: () => "test" }));
jest.mock("react-router-dom", () => ({
    ...jest.requireActual<typeof import("react-router-dom")>("react-router-dom"),
    useParams: () => ({ screenId: Buffer.from("pages/info.html").toString("base64url") }),
    Navigate: ({ to }: { to: string }) => <span>{to}</span>,
}));
jest.mock("readium-desktop/common/language-string", () => ({ convertMultiLangStringToString: (value: string) => value }));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({ useTranslator: () => [(key: string) => key] }));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({
    useSelector: (selector: (state: typeof mockState) => unknown) => selector(mockState),
}));
jest.mock("readium-desktop/renderer/common/hooks/useDispatch", () => ({ useDispatch: () => mockDispatch }));
jest.mock("readium-desktop/renderer/library/components/layout/LibraryLayout", () => ({ children }: React.PropsWithChildren) => <main>{children}</main>);
jest.mock("readium-desktop/renderer/library/components/settings/Settings", () => ({ Settings: (): null => null }));
jest.mock("readium-desktop/renderer/library/routing", () => ({ resolveDisplayType: (): undefined => undefined }));
jest.mock("readium-desktop/renderer/common/components/SkipLink", () => (): null => null);
jest.mock("readium-desktop/renderer/library/components/catalog/PublicationAddButton", () => (): null => null);
jest.mock("readium-desktop/renderer/common/components/SVG", () => (): null => null);
jest.mock("readium-desktop/renderer/common/components/Loader", () => (): null => null);
jest.mock("readium-desktop/renderer/assets/styles/components/profileScreen.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/alert.modals.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/modals.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/global.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/header.scss", () => ({}));

const mockDispatch = jest.fn();
const request = jest.fn<typeof fetch>();
const dom = new JSDOM("<!doctype html><body><button id='outside'>Other</button></body>", { pretendToBeVisual: true, url: "http://localhost" });
const globals = new Map<string, PropertyDescriptor | undefined>();
let Screen: React.ComponentType;
let Welcome: React.ComponentType;
let root: Root;
let host: HTMLDivElement;

function state(version: number, enable = false) {
    const presentation = {
        images: [{ rel: "welcome-screen", href: "banner.svg" }],
        links: [{ rel: "screen", href: "pages/info.html", title: "Help" }, { rel: "welcome-screen", href: "pages/hello.html" }],
    };
    return {
        i18n: { locale: "en" },
        router: { location: { pathname: "/home" } }, history: [] as const, settings: {}, keyboard: { shortcuts: {} }, screenReader: {},
        customization: {
            activate: { id: "p" }, lock: { state: "IDLE" }, welcomeScreen: { enable },
            history: [] as Array<{ id: string; version: number | undefined }>,
            provision: [{ id: "p", revision: String(version).repeat(64), version, presentation }],
        },
    };
}
let mockState = state(1);

beforeAll(() => {
    const browser: Record<string, unknown> = {
        fetch: request, IS_REACT_ACT_ENVIRONMENT: true, CSS: { escape: jest.requireActual("css.escape") },
        ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    };
    for (const key of [
        "window", "document", "navigator", "Node", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLSelectElement",
        "HTMLFieldSetElement", "HTMLIFrameElement", "HTMLTextAreaElement", "HTMLAnchorElement", "SVGElement", "Element",
        "Event", "MouseEvent", "KeyboardEvent", "NodeFilter", "DocumentFragment", "MutationObserver", "CustomEvent",
        "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame", "DOMParser",
    ]) browser[key] = dom.window[key as keyof Window];
    for (const [key, value] of Object.entries(browser)) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    // Load DOMPurify and React Aria after installing the browser globals.
    Screen = jest.requireActual<typeof import("readium-desktop/renderer/library/components/customization/Customization")>(
        "readium-desktop/renderer/library/components/customization/Customization").default;
    Welcome = jest.requireActual<typeof import("readium-desktop/renderer/common/components/customizationProfileDialog")>(
        "readium-desktop/renderer/common/components/customizationProfileDialog").CustomizationProfileDialog;
});

beforeEach(() => {
    request.mockReset();
    mockDispatch.mockClear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = jest.requireActual<typeof import("react-dom/client")>("react-dom/client").createRoot(host);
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

function pendingResponse() {
    let finish: (response: Response) => void;
    request.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    return finish;
}

test("keeps keyboard focus on the same header destination when catalogs move and labels change", async () => {
    const { MemoryRouter } = jest.requireActual<typeof import("react-router-dom")>("react-router-dom");
    const Header = jest.requireActual<typeof import("readium-desktop/renderer/library/components/layout/LibraryHeader")>(
        "readium-desktop/renderer/library/components/layout/LibraryHeader").default;
    const render = () => React.act(async () => root.render(
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Header /></MemoryRouter>,
    ));
    mockState = state(1);
    await render();
    const help = host.querySelector<HTMLAnchorElement>('[title="Help"]');
    const route = help.href;
    help.focus();
    mockState = state(2);
    const catalog = { rel: "catalog", href: "https://example.com/books", title: "Books" };
    delete mockState.customization.provision[0].presentation.links[0].title;
    mockState.customization.provision[0].presentation.links.push(catalog);
    await render();
    expect(document.activeElement).toBe(help);
    expect(help.href).toBe(route);
    expect(help.title).toBe("catalog.customization.fallback.screen");
    const books = host.querySelector<HTMLAnchorElement>('[title="Books"]');
    books.focus();
    mockState = state(3);
    mockState.customization.provision[0].presentation.links.push(
        { rel: "catalog", href: "https://example.com/other", title: "Other" }, { ...catalog, title: "New title" });
    await render();
    expect(document.activeElement).toBe(books);
    expect(books.title).toBe("New title");
    const navigation = host.querySelector("nav")!;
    expect(navigation.querySelector("h1, h2, h3, [role=heading]")).toBeNull();
    expect(Array.from(navigation.querySelectorAll("a"), link => link.getAttribute("aria-label"))).toEqual([
        "header.homeTitle", "header.allBooks", "header.catalogs", "Other", "New title", "Help",
    ]);
});

test("leaves outside focus on late initial load and falls back to the heading if a focused link becomes text", async () => {
    mockState = state(1);
    const finish = pendingResponse();
    await React.act(async () => root.render(<Screen />));
    const outside = document.getElementById("outside");
    outside.focus();
    await React.act(async () => finish(new Response('<h1>First</h1><a id="help" href="#details">Help</a>')));
    expect(document.activeElement).toBe(outside);
    document.getElementById("help").focus();
    mockState = state(2);
    request.mockResolvedValueOnce(new Response('<h1>Second</h1><span id="help">Offline</span>'));
    await React.act(async () => root.render(<Screen />));
    expect(document.activeElement).toBe(host.querySelector("h1"));
});

test("refreshes the same screen in place, cancels stale content and respects keyboard focus", async () => {
    mockState = state(1);
    request.mockResolvedValueOnce(new Response("<h1>First</h1>"));
    await React.act(async () => root.render(<Screen />));
    expect(document.activeElement).toBe(host.querySelector("h1"));
    const outside = document.getElementById("outside");
    outside.focus();
    const main = host.querySelector("main");
    main.scrollTop = 90;
    mockState = state(1);
    await React.act(async () => root.render(<Screen />));
    expect(request).toHaveBeenCalledTimes(1);
    const finish = pendingResponse();
    mockState = state(2);
    await React.act(async () => root.render(<Screen />));
    expect(host.querySelector("h1").textContent).toBe("First");
    mockState = state(3);
    request.mockResolvedValueOnce(new Response('<h1>New</h1><script>alert()</script><img src="../logo.svg?v=3#icon">'));
    await React.act(async () => root.render(<Screen />));
    expect(request.mock.calls[1][1].signal.aborted).toBe(true);
    await React.act(async () => finish(new Response("<h1>Late</h1>")));
    expect(host.querySelector("h1").textContent).toBe("New");
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("img").getAttribute("src")).toBe(profileAssetUrl(profileBaseUrl("p", "3".repeat(64)), "logo.svg") + "?v=3#icon");
    expect(document.activeElement).toBe(outside);
    expect(host.querySelector("main").scrollTop).toBe(90);
    mockState = state(4);
    request.mockResolvedValueOnce(new Response('<h1>Fourth</h1><a id="help" href="#details">Help</a>'));
    await React.act(async () => root.render(<Screen />));
    const help = document.getElementById("help");
    help.focus();
    mockState = state(5);
    request.mockResolvedValueOnce(new Response('<h1>Fifth</h1><a id="help" href="#details">More help</a>'));
    await React.act(async () => root.render(<Screen />));
    expect(document.activeElement).toBe(document.getElementById("help"));
    expect(document.activeElement).not.toBe(help);
    expect(host.querySelector("main").scrollTop).toBe(90);
    mockState.customization.provision[0].presentation.links = [];
    await React.act(async () => root.render(<Screen />));
    expect(host.textContent).toBe("/home");
});

test("discards an unsaved welcome choice when a profile is deactivated and reactivated", async () => {
    mockState = state(1, true);
    request.mockResolvedValueOnce(new Response("<h1>Welcome</h1>"));
    await React.act(async () => root.render(<Welcome />));
    await React.act(async () => document.querySelector<HTMLInputElement>("#wizardCheckbox").click());
    expect(document.querySelector('[role="checkbox"]').getAttribute("aria-checked")).toBe("true");
    mockState.customization.activate.id = "";
    await React.act(async () => root.render(<Welcome />));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    mockState = state(2, true);
    request.mockResolvedValueOnce(new Response("<h1>Again</h1>"));
    await React.act(async () => root.render(<Welcome />));
    expect(document.querySelector('[role="checkbox"]').getAttribute("aria-checked")).toBe("false");
    expect(mockDispatch).not.toHaveBeenCalled();
});

test.each([true, false])("acknowledges only a displayed welcome when dismissed during replacement (suppress: %s)", async (suppress) => {
    mockState = state(1, true);
    request.mockResolvedValueOnce(new Response("<h1>Welcome</h1>"));
    await React.act(async () => root.render(<Welcome />));
    expect(document.querySelector('[role="alertdialog"] h1').textContent).toBe("Welcome");
    expect(document.querySelector('[role="checkbox"]').getAttribute("aria-checked")).toBe("false");
    if (suppress) await React.act(async () => document.querySelector<HTMLInputElement>("#wizardCheckbox").click());
    mockState = state(1, true);
    await React.act(async () => root.render(<Welcome />));
    expect(request).toHaveBeenCalledTimes(1);
    const finish = pendingResponse();
    mockState = state(2, true);
    await React.act(async () => root.render(<Welcome />));
    const buttons = document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button');
    await React.act(async () => buttons[suppress ? 0 : buttons.length - 1].click());
    expect(mockDispatch.mock.calls).toEqual([
        [customizationActions.addHistory.build("p", suppress ? undefined : 1)],
        [customizationActions.welcomeScreen.build(false)],
    ]);
    mockState = state(2);
    await React.act(async () => root.render(<Welcome />));
    await React.act(async () => finish(new Response("<h1>Late</h1>")));
    expect(request.mock.calls[1][1].signal.aborted).toBe(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
});

test("refreshes an open welcome and records the new version when suppression is unchecked", async () => {
    mockState = state(1);
    await React.act(async () => root.render(<Welcome />));
    expect(request).not.toHaveBeenCalled();
    mockState = state(1, true);
    mockState.customization.history.push({ id: "p", version: undefined });
    request.mockResolvedValueOnce(new Response(`<section>
        <style>button { letter-spacing: 8px !important; }</style>
        <h1>First</h1><a href="https://example.test/">Learn more</a>
    </section>`));
    await React.act(async () => root.render(<Welcome />));
    // The test renderer has no constructable stylesheets. Keep the content if CSS parsing fails.
    expect(document.querySelector('[role="alertdialog"] style')).toBeNull();
    const link = document.querySelector<HTMLAnchorElement>('[role="alertdialog"] a');
    link.focus();
    const checkbox = document.querySelector<HTMLElement>('[role="checkbox"]');
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    await React.act(async () => {
        checkbox.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
    });
    expect(document.activeElement).toBe(link);
    mockState = state(2, true);
    mockState.customization.history.push({ id: "p", version: undefined });
    request.mockResolvedValueOnce(new Response('<h1>Second</h1><img src="../inside.svg" onerror="alert()">'));
    await React.act(async () => root.render(<Welcome />));
    const base = profileBaseUrl("p", "2".repeat(64));
    expect(request.mock.calls[1][0]).toBe(profileAssetUrl(base, "pages/hello.html"));
    expect(document.querySelector('[role="alertdialog"] h1').textContent).toBe("Second");
    expect(document.querySelector("[onerror]")).toBeNull();
    expect(Array.from(document.querySelectorAll("img"), (image) => image.getAttribute("src"))).toEqual([
        profileAssetUrl(base, "banner.svg"), profileAssetUrl(base, "inside.svg"),
    ]);
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    await React.act(async () => document.querySelector<HTMLButtonElement>('[aria-label="accessibility.closeDialog"]').click());
    expect(mockDispatch).toHaveBeenCalledWith(customizationActions.addHistory.build("p", 2));
});
