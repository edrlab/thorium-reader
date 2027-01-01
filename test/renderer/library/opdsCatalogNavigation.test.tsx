/* eslint-disable @typescript-eslint/no-require-imports -- DOM-dependent modules load after JSDOM globals. */
import * as React from "react";
import type { Root } from "react-dom/client";
import { applyMiddleware, combineReducers, legacy_createStore as createStore, Middleware, Store } from "redux";
import { installLibraryDom } from "./libraryDom";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { CodeError } from "readium-desktop/common/codeError.class";
import { defaultKeyboardShortcuts } from "readium-desktop/common/keyboard";
import { RegistrySearchResult } from "readium-desktop/common/models/registry";
import { apiActions, keyboardActions } from "readium-desktop/common/redux/actions";
import { keyboardReducer } from "readium-desktop/common/redux/reducers/keyboard";
import { screenReaderReducer } from "readium-desktop/common/redux/reducers/screenReader";
import { BROWSE_OPDS_API_REQUEST_ID } from "readium-desktop/renderer/library/opds/constants";
import { buildOpdsBrowserRoute } from "readium-desktop/renderer/library/opds/route";
import { libraryApiReducer } from "readium-desktop/renderer/library/redux/reducers/api";
import { opdsHeaderLinkReducer } from "readium-desktop/renderer/library/redux/reducers/opds";
import { headerLinksUpdate } from "readium-desktop/renderer/library/redux/actions/opds";

const mockApi = jest.fn<(method: string, ...args: unknown[]) => Promise<unknown>>();
const mockHistoryPush = jest.fn();
const mockOpenExternal = jest.fn<(url: string) => Promise<void>>();
jest.mock("electron", () => ({ ipcRenderer: { on: jest.fn() }, shell: { openExternal: (url: string) => mockOpenExternal(url) } }));
jest.mock("readium-desktop/renderer/library/apiAction", () => ({ apiAction: mockApi }));
jest.mock("readium-desktop/renderer/library/components/layout/LibraryHeader", () => ({ __esModule: true, default: () => <nav /> }));
jest.mock("readium-desktop/renderer/library/redux/sagas/opds", () => ({ SEARCH_TERM: "{searchTerms}" }));
jest.mock("readium-desktop/renderer/library/routing", () => ({
    dispatchHistoryPush: () => mockHistoryPush,
    resolveRouterLocationState: (state: unknown) => state,
    routes: { "/opds/browse": { path: "/opds/:opdsId/browse/:level/:name/:url" } },
}));
jest.mock("readium-desktop/renderer/common/translator.context", () => ({
    TranslatorContext: React.createContext({ __: (key: string) => key, translate: (key: string) => key }),
}));
jest.mock("readium-desktop/renderer/common/components/SVG", () => ({ __esModule: true, default: () => <span /> }));
jest.mock("readium-desktop/renderer/assets/styles/components/allPublicationsPage.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/catalogs.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/dropdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/inputs.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/modals.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/opdsBrowserOptions.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/global.scss", () => ({}));

let Provider: typeof import("react-redux").Provider;
let MemoryRouter: typeof import("react-router-dom").MemoryRouter;
let useLocation: typeof import("react-router-dom").useLocation;
let RegistryAddFormDialog: typeof import("readium-desktop/renderer/library/components/dialog/RegistryAddForm").RegistryAddFormDialog;
let BrowserOptions: typeof import("readium-desktop/renderer/library/components/opds/BrowserOptions").BrowserOptions;
let SearchForm: typeof import("readium-desktop/renderer/library/components/opds/SearchForm").default;
let LibraryLayout: typeof import("readium-desktop/renderer/library/components/layout/LibraryLayout").default;
let restoreDom: () => void;
let host: HTMLDivElement;
let root: Root;
let store: Store;

const catalog = "https://library.invalid/books";
const route = buildOpdsBrowserRoute("catalog-a", "Library", catalog);
const initialLocation = { pathname: route, state: { displayType: "list" } };
const requests: apiActions.request.TAction[] = [];
const captureRequests: Middleware = () => next => action => {
    const request = action as apiActions.request.TAction;
    if (request.type === apiActions.request.ID) requests.push(request);
    return next(action);
};

beforeAll(() => {
    restoreDom = installLibraryDom();
    ({ Provider } = require("react-redux"));
    ({ MemoryRouter, useLocation } = require("react-router-dom"));
    ({ RegistryAddFormDialog } = require("readium-desktop/renderer/library/components/dialog/RegistryAddForm"));
    ({ BrowserOptions } = require("readium-desktop/renderer/library/components/opds/BrowserOptions"));
    ({ default: SearchForm } = require("readium-desktop/renderer/library/components/opds/SearchForm"));
    ({ default: LibraryLayout } = require("readium-desktop/renderer/library/components/layout/LibraryLayout"));
});

beforeEach(() => {
    mockApi.mockReset().mockResolvedValue({ catalogUrl: catalog, authenticated: false, links: {} });
    mockHistoryPush.mockClear();
    requests.length = 0;
    store = createStore(combineReducers({
        api: libraryApiReducer, keyboard: keyboardReducer, screenReader: screenReaderReducer,
        router: (state = { location: initialLocation }, action: { type: string; location?: typeof initialLocation }) =>
            action.type === "visit" && action.location ? { location: action.location } : state,
        opds: combineReducers({ browser: combineReducers({
            header: opdsHeaderLinkReducer,
            breadcrumb: () => [{ name: "Catalogs" }, { name: "Library" }, { name: "opds.shelf" }],
            search: () => ({ url: "https://library.invalid/books?q={searchTerms}" }),
        }) }),
        settings: () => ({}), i18n: () => ({ locale: "en" }),
    }), applyMiddleware(captureRequests));
    host = document.createElement("div");
    document.body.append(host);
    root = (require("react-dom/client") as typeof import("react-dom/client")).createRoot(host);
});

afterEach(async () => {
    await React.act(async () => root.unmount());
    host.remove();
});
afterAll(() => {
    restoreDom();
});

async function activate(element: HTMLElement) {
    expect(element).toBeTruthy();
    await React.act(async () => {
        element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
        element.click();
    });
}

const button = (label: string) => Array.from(document.querySelectorAll("button")).find(el => el.textContent === label);
const add = () => button("opds.addForm.addButton");
const search = () => button("header.searchPlaceholder");
const hit = () => document.querySelector<HTMLButtonElement>("li button[aria-pressed]");
const library = { title: "Library", url: catalog, authenticationUrl: "https://library.invalid/login" };
const iconUrl = "https://library.invalid/icon.png";
const archive = { title: "Archive", url: "https://archive.invalid/books" };

async function openRegistry() {
    await React.act(async () => root.render(<Provider store={store}><RegistryAddFormDialog /></Provider>));
    await activate(button("opds.registry.title"));
}

async function editQuery(value: string) {
    const input = document.getElementById("registry-search");
    await React.act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function respond(request: apiActions.request.TAction, result: RegistrySearchResult | CodeError) {
    await React.act(async () => { store.dispatch(apiActions.result.build(request.meta.api, result)); });
}

test("registry trims queries, ignores late hits, and allows retry after an error", async () => {
    await openRegistry();
    await editQuery("   ");
    expect(search().disabled).toBe(true);
    expect(add().disabled).toBe(true);
    await editQuery("  old  ");
    await activate(search());
    expect(requests[0]).toMatchObject({
        meta: { api: { moduleId: "opds", methodId: "searchRegistry" } }, payload: ["old", 1],
    });
    expect(document.querySelector("[aria-live=\"polite\"][aria-busy=\"true\"]").textContent).toContain("opds.registry.loading");
    await editQuery("new");
    await activate(search());
    expect(requests[1].payload).toEqual(["new", 1]);
    await respond(requests[1], { feeds: [archive], hasNext: false });
    await activate(hit());
    await respond(requests[0], { feeds: [library], hasNext: true });
    expect(hit().textContent).toContain(archive.title);
    expect(hit().getAttribute("aria-pressed")).toBe("true");
    expect(add().disabled).toBe(false);

    await editQuery("offline");
    expect(hit()).toBeNull();
    expect(add().disabled).toBe(true);
    await activate(search());
    await respond(requests[2], new CodeError(503, "Unavailable"));
    expect(document.querySelector("[role=\"alert\"]").textContent).toBe("opds.registry.error");
    await activate(search());
    expect(requests[3].payload).toEqual(["offline", 1]);
    expect(document.querySelector("[role=\"alert\"]")).toBeNull();
    await respond(requests[3], { feeds: [], hasNext: false });
    expect(document.querySelector("[role=\"dialog\"]").textContent).toContain("opds.registry.empty");
    expect(add().disabled).toBe(true);
    await activate(button("dialog.cancel"));
    expect(document.querySelector("[role=\"dialog\"]")).toBeNull();
    expect(requests).toHaveLength(4);
});

test("paging the registry clears the selection and Enter adds the active feed with its separate icon", async () => {
    await openRegistry();
    await editQuery("books");
    await activate(search());
    const firstPage = { feeds: [{ ...library, iconUrl }], hasNext: true };
    await respond(requests[0], firstPage);
    const icon = hit().querySelector("img");
    expect(icon.src).toBe(iconUrl);
    await React.act(async () => { icon.dispatchEvent(new Event("error")); });
    expect(hit().querySelector("img")).toBeNull();
    await activate(hit());
    expect(add().disabled).toBe(false);
    await activate(button("opds.next"));
    expect(add().disabled).toBe(true);
    expect(requests[1].payload).toEqual(["books", 2]);
    await respond(requests[1], { feeds: [archive], hasNext: false });
    expect(button("opds.next")).toBeUndefined();
    await activate(hit());
    await activate(button("opds.previous"));
    expect(add().disabled).toBe(true);
    expect(requests[2].payload).toEqual(["books", 1]);
    await respond(requests[2], firstPage);
    await React.act(async () => {
        hit().focus();
        hit().dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    });
    // The form forwards Enter to its Add button on the next task, after updating selection.
    await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(requests).toHaveLength(4);
    expect(requests[3]).toMatchObject({
        meta: { api: { moduleId: "opds", methodId: "addFeed" } }, payload: [library, "registry", iconUrl],
    });
    expect(requests[3].payload[0]).not.toHaveProperty("iconUrl");
    expect(document.querySelector("[role=\"dialog\"]")).toBeNull();
});

function MirrorLocation() {
    const location = useLocation();
    React.useEffect(() => { store.dispatch({ type: "visit", location }); }, [location]);
    return <></>;
}

async function renderCatalog(withMenu = true) {
    await React.act(async () => root.render(<Provider store={store}>
        <MemoryRouter initialEntries={[store.getState().router.location]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <LibraryLayout page="opds.breadcrumbRoot" title="Library" catalogHeader={<nav />}
                catalogOptions={withMenu ? <BrowserOptions /> : undefined} search={<SearchForm />}>
                <button>Book</button>
            </LibraryLayout>
            {!withMenu && <MirrorLocation />}
        </MemoryRouter>
    </Provider>));
}

async function chord(...keys: string[]) {
    await React.act(async () => {
        for (const code of keys) document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, code }));
        for (const code of keys.reverse()) document.activeElement.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, code }));
    });
}

// Browser supplies a menu. LibraryLayout also supports a header with individual action links.
test("standalone catalog actions preserve list view and depth on Space, modified clicks and canonical refresh", async () => {
    const bookshelf = "https://library.invalid/loans";
    const self = "https://library.invalid/loans?page=2";
    store.dispatch(headerLinksUpdate.build({ start: catalog, bookshelf, self }));
    await renderCatalog(false);
    const [home, shelf] = Array.from(host.querySelectorAll<HTMLAnchorElement>("a[href]"));
    const refresh = host.querySelector<HTMLButtonElement>("button[aria-label=\"header.refreshTitle\"]");
    const shelfPath = buildOpdsBrowserRoute("catalog-a", "opds.shelf", bookshelf, 3);
    expect(home.getAttribute("href")).toBe(route);
    expect(shelf.getAttribute("href")).toBe(shelfPath);
    for (const link of [shelf, home]) {
        link.focus();
        await React.act(async () => {
            for (const type of ["keydown", "keyup"]) {
                const space = new KeyboardEvent(type, { key: " ", code: "Space", bubbles: true, cancelable: true });
                link.dispatchEvent(space);
                expect(space.defaultPrevented).toBe(true);
            }
        });
        expect(store.getState().router.location).toMatchObject({
            pathname: link === home ? route : shelfPath, state: initialLocation.state,
        });
    }

    await React.act(async () => {
        shelf.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
    });
    expect(store.getState().router.location.pathname).toBe(shelfPath);
    expect(shelf.getAttribute("href")).toBe(buildOpdsBrowserRoute("catalog-a", "opds.shelf", bookshelf, 4));
    await activate(refresh);
    expect(mockHistoryPush).toHaveBeenLastCalledWith(expect.objectContaining({
        pathname: buildOpdsBrowserRoute("catalog-a", "opds.shelf", self, 3),
    }), initialLocation.state);
    await React.act(async () => {
        home.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true }));
    });
    expect(store.getState().router.location.pathname).toBe(route);
    await React.act(async () => { store.dispatch(headerLinksUpdate.build({})); });
    expect(host.querySelector("a[href]")).toBeNull();
    await activate(refresh);
    expect(mockHistoryPush).toHaveBeenLastCalledWith(expect.objectContaining({ pathname: route }), initialLocation.state);
});

test("live shortcut changes move catalog focus without stealing keys from the search field or the next screen", async () => {
    await renderCatalog();
    await chord("ControlLeft", "KeyT");
    expect(document.activeElement.id).toBe("main-toolbar");
    await chord("ControlLeft", "F10");
    expect(document.activeElement.id).toBe("main-content");
    await React.act(async () => {
        store.dispatch(keyboardActions.setShortcuts.build({
            ...defaultKeyboardShortcuts, FocusToolbar: { control: true, key: "F8" },
            FocusMain: { control: true, key: "F7" }, FocusSearch: { control: true, key: "F6" },
        }, false));
    });
    await chord("ControlLeft", "KeyT");
    expect(document.activeElement.id).toBe("main-content");
    await chord("ControlLeft", "F8");
    expect(document.activeElement.id).toBe("main-toolbar");
    const input = host.querySelector("input");
    await chord("ControlLeft", "F6");
    expect(document.activeElement).toBe(input);
    await chord("ControlLeft", "F7");
    expect(document.activeElement).toBe(input);
    button("Book").focus();
    await chord("ControlLeft", "F7");
    expect(document.activeElement.id).toBe("main-content");
    await chord("ControlLeft", "ShiftLeft", "F12");
    expect(store.getState().screenReader.activate).toBe(true);
    await React.act(async () => root.render(<div />));
    await chord("ControlLeft", "ShiftLeft", "F12");
    expect(store.getState().screenReader.activate).toBe(true);
});

test("catalog search preserves the view and restores a query only on its own results page", async () => {
    await renderCatalog();
    const form = host.querySelector("form");
    const input = host.querySelector("input");
    await chord("ControlLeft", "KeyF");
    expect(document.activeElement).toBe(input);
    await React.act(async () => form.requestSubmit());
    expect(mockHistoryPush).not.toHaveBeenCalled();

    input.value = "Café & tea!";
    await React.act(async () => form.requestSubmit());
    const state = { displayType: "list", opdsSearchTerm: input.value };
    const pathname = buildOpdsBrowserRoute("catalog-a", input.value, catalog + "?q=Caf%C3%A9%20%26%20tea%21");
    expect(mockHistoryPush).toHaveBeenCalledWith(expect.objectContaining({ pathname }), state);

    await activate(search());
    expect(form.dataset.open).toBe("false");
    await React.act(async () => { store.dispatch({ type: "visit", location: { pathname: route, state } }); });
    expect(input.value).toBe("");
    await React.act(async () => { store.dispatch({ type: "visit", location: { pathname, state } }); });
    expect(input.value).toBe(state.opdsSearchTerm);
    expect(form.dataset.open).toBe("true");
    button("Book").focus();
    await chord("ControlLeft", "KeyF");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, state.opdsSearchTerm.length]);
});

test("reopening options after a failed lookup keeps advertised links and discards late account actions", async () => {
    let finish: (value: unknown) => void;
    mockApi.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
        .mockRejectedValueOnce(new Error("No saved data"));
    const wishlist = { url: "https://library.invalid/wishlist" };
    store.dispatch(apiActions.result.build({
        requestId: BROWSE_OPDS_API_REQUEST_ID, moduleId: "httpbrowser", methodId: "browse",
    }, { url: catalog, isSuccess: true, data: { opds: { title: "Library", links: { wishlist: [wishlist] } } } }));
    await renderCatalog();
    const options = host.querySelector<HTMLButtonElement>("button[aria-label=\"opds.browserMenu.options\"]");
    await activate(options);
    expect(mockApi).toHaveBeenCalledWith("opds/getBrowserOptions", "catalog-a", catalog, undefined);
    await activate(document.querySelector("[role=\"menuitem\"][data-key=\"refresh\"]"));
    await activate(options);
    expect(mockApi).toHaveBeenCalledTimes(2);
    await React.act(async () => finish({
        authenticated: true, catalogUrl: catalog, links: { shelf: { url: "https://library.invalid/loans" } },
    }));
    expect(Array.from(document.querySelectorAll("[role=\"menuitem\"]"), item => item.textContent))
        .toEqual(["opds.browserMenu.wishlist", "header.refreshTitle"]);
    await activate(document.querySelector("[role=\"menuitem\"][data-key=\"wishlist\"]"));
    expect(mockHistoryPush).toHaveBeenCalledWith(expect.objectContaining({
        pathname: buildOpdsBrowserRoute("catalog-a", "opds.browserMenu.wishlist", wishlist.url, 3),
    }), { displayType: "list" });
});

test("a rejected external profile edit leaves the account dialog usable and dismissible", async () => {
    const profile = { url: "https://library.invalid/account", type: "application/opds-profile+json" };
    const editUrl = "https://library.invalid/account/edit";
    store.dispatch(apiActions.result.build({
        requestId: BROWSE_OPDS_API_REQUEST_ID, moduleId: "httpbrowser", methodId: "browse",
    }, { url: catalog, isSuccess: true, data: { opds: { title: "Library", links: { profile: [profile] } } } }));
    mockApi.mockResolvedValueOnce({ catalogUrl: catalog, authenticated: true, links: {} })
        .mockResolvedValueOnce({ name: "Reader", editUrl });
    mockOpenExternal.mockRejectedValueOnce(new Error("External browsing disabled"));
    await renderCatalog();
    await activate(host.querySelector("button[aria-label=\"opds.browserMenu.options\"]"));
    await activate(document.querySelector("[role=\"menuitem\"][data-key=\"profile\"]"));
    expect(mockApi).toHaveBeenLastCalledWith("opds/getUserProfile", "catalog-a", profile.url);
    await activate(button("catalog.userProfile.edit"));
    expect(mockOpenExternal).toHaveBeenCalledWith(editUrl);
    expect(document.querySelector("[role=\"dialog\"] h3").textContent).toBe("Reader");
    await activate(button("accessibility.closeDialog"));
    expect(document.querySelector("[role=\"dialog\"]")).toBeNull();
});
