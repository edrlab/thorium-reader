import "reflect-metadata";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { shell } from "electron";
import * as React from "react";
import type { Root } from "react-dom/client";
import { Provider } from "react-redux";
import { MemoryRouter, useLocation } from "react-router-dom";
import { combineReducers, createStore, type Store } from "redux";

import { OPDSAvailabilityEnum } from "@r2-opds-js/opds/opds2/opds2-availability";
import { defaultKeyboardShortcuts } from "readium-desktop/common/keyboard";
import { apiActions, dialogActions, readerActions } from "readium-desktop/common/redux/actions";
import { dialogReducer } from "readium-desktop/common/redux/reducers/dialog";
import { keyboardReducer } from "readium-desktop/common/redux/reducers/keyboard";
import { setLocale, translator } from "readium-desktop/common/services/translator";
import type { IOpdsPublicationView } from "readium-desktop/common/views/opds";
import { apiReducer } from "readium-desktop/renderer/common/redux/reducers/api";
import { TranslatorContext } from "readium-desktop/renderer/common/translator.context";
import { buildOpdsBrowserRoute, parseOpdsBrowserRoute } from "readium-desktop/renderer/library/opds/route";
import { ContentType } from "readium-desktop/utils/contentType";
import { installLibraryDom } from "../library/libraryDom";

const mockHistoryPush = jest.fn<(location: { pathname: string }) => void>();
jest.mock("electron", () => ({ shell: { openExternal: jest.fn() } }));
jest.mock("readium-desktop/renderer/library/routing", () => ({
    dispatchHistoryPush: () => mockHistoryPush,
    routes: { "/opds/browse": { path: "/opds/:opdsId/browse/:level/:name/:url" } },
}));
for (const stylesheet of ["bookDetailsDialog", "global", "components/buttons", "components/dropdown", "components/tags"]) {
    jest.doMock("readium-desktop/renderer/assets/styles/" + stylesheet + ".scss", () => ({}));
}

const catalog = "https://library.test/books";
const book: IOpdsPublicationView = {
    baseUrl: catalog, documentTitle: "Collected stories", authorsLangString: [], catalogLinkView: [], numberOfPages: 40,
};
const queued = { url: catalog + "/queued.epub", type: "application/epub+zip", title: "Queued" };
const reducer = combineReducers({
    keyboard: keyboardReducer, dialog: dialogReducer, api: apiReducer, i18n: () => ({ locale: "en" }),
    opds: () => ({ browser: { breadcrumb: [] as string[] } }),
    router: () => ({ location: { pathname: buildOpdsBrowserRoute("local", "Catalog", catalog) } }),
    download: () => [[{ downloadUrls: [queued.url] }, 0]],
});
let store: Store<ReturnType<typeof reducer>>;
let restoreDom: () => void;
let root: Root;
let host: HTMLElement;
let SkipLink: typeof import("readium-desktop/renderer/common/components/SkipLink").default;
type TagsModule = typeof import("readium-desktop/renderer/common/components/dialog/publicationInfos/tag/tagButton");
let TagButton: TagsModule["TagButton"];
let TagReaderButton: TagsModule["TagReaderButton"];
let OpdsControls: typeof import("readium-desktop/renderer/library/components/dialog/publicationInfos/opdsControls/OpdsControls").default;

beforeAll(async () => {
    await setLocale("en");
    restoreDom = installLibraryDom();
    host = document.createElement("main");
    document.body.append(host);
    SkipLink = jest.requireActual<{ default: typeof SkipLink }>("readium-desktop/renderer/common/components/SkipLink").default;
    ({ TagButton, TagReaderButton } = jest.requireActual<TagsModule>(
        "readium-desktop/renderer/common/components/dialog/publicationInfos/tag/tagButton"));
    OpdsControls = jest.requireActual<{ default: typeof OpdsControls }>(
        "readium-desktop/renderer/library/components/dialog/publicationInfos/opdsControls/OpdsControls").default;
});

beforeEach(() => {
    store = createStore(reducer);
    root = jest.requireActual<typeof import("react-dom/client")>("react-dom/client").createRoot(host);
    jest.mocked(shell.openExternal).mockResolvedValue(undefined);
});

afterEach(async () => {
    await React.act(async () => root?.unmount());
    jest.restoreAllMocks();
    jest.clearAllMocks();
});

afterAll(() => restoreDom());

async function render(child: React.ReactElement) {
    await React.act(async () => root.render(
        <Provider store={store}><TranslatorContext.Provider value={translator}>{child}</TranslatorContext.Provider></Provider>,
    ));
}

test("the library skip link retains focus while content is loading and focuses the new results once ready", async () => {
    const skip = <SkipLink label="Skip to results" anchorId="results"
        tooltipkeyboardShortcuts={[defaultKeyboardShortcuts.FocusMain]} tooltipkeyboardShortcutsNames={["Focus main"]} />;
    await render(<>{skip}</>);
    const button = host.querySelector("button");
    await React.act(async () => { button.focus(); button.click(); });
    expect(document.activeElement).toBe(button);
    await render(<>{skip}<section id="results" tabIndex={-1}>Book list</section></>);
    await React.act(async () => button.click());
    expect(document.activeElement).toBe(host.querySelector("#results"));
});

test("keyboard and modified clicks preserve a multilingual local tag and activate only linked OPDS subjects", async () => {
    const local = "café & قصص / #1";
    const subject = { name: "日本語", link: [{ url: catalog + "/ja" }] };
    const follow = jest.fn();
    function Tags() {
        const location = useLocation();
        return <>
            <TagButton tag={local} pubId="local" index={0} location={location} onClickDeleteCb={() => jest.fn()} />
            <TagButton tag={subject} location={location} onClickLinkCb={tag => () => follow(tag)} />
            <TagButton tag={{ name: "العربية", link: [] }} location={location} onClickLinkCb={tag => () => follow(tag)} />
            <output>{location.pathname}|{new URLSearchParams(location.search).get("value")}|{location.state?.displayType}</output>
        </>;
    }
    await render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Tags /></MemoryRouter>);
    const links = Array.from(host.querySelectorAll("a"));
    expect(links.map(link => link.textContent)).toEqual([local, subject.name]);
    expect(host.textContent).toContain("العربية");
    const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    await React.act(async () => {
        links[0].dispatchEvent(space);
        links[0].dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true, cancelable: true }));
    });
    expect(space.defaultPrevented).toBe(true);
    expect(host.querySelector("output").textContent).toBe("/library|" + local + "|list");
    const modified = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    await React.act(async () => {
        links[0].dispatchEvent(modified);
        links[1].dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(modified.defaultPrevented).toBe(true);
    expect(follow.mock.calls).toEqual([[subject]]);
    await render(<TagReaderButton pubId="local" tag={local} />);
    expect(host.textContent).toBe(local);
    expect(host.querySelector("a, button")).toBeNull();
});

test("a queued EPUB blocks duplicate downloads but leaves online reading and previews available", async () => {
    const full = { url: catalog + "/full", type: ContentType.Html, title: "Full text" };
    const sample = { url: catalog + "/sample", type: ContentType.Xhtml, title: "Preview" };
    await render(<OpdsControls opdsPublicationView={{
        ...book, openAccessLinks: [queued, full], sampleOrPreviewLinks: [queued, sample],
    }} />);
    const buttons = Array.from(host.querySelectorAll("button"));
    expect(buttons.filter(button => button.disabled).map(button => button.title)).toEqual(["Queued", "Queued"]);
    await React.act(async () => { for (const button of buttons) button.click(); });
    expect(jest.mocked(shell.openExternal).mock.calls).toEqual([[full.url], [sample.url]]);
});

test("Read opens the local copy corresponding to each acquisition without repeating the import", async () => {
    const dispatch = jest.spyOn(store, "dispatch");
    const copy = (id: string) => [{ url: catalog + "/" + id, localBookshelfPublicationId: id }];
    await render(<OpdsControls opdsPublicationView={{
        ...book, openAccessLinks: copy("full"), sampleOrPreviewLinks: copy("sample"), buyLinks: copy("purchase"), borrowLinks: copy("loan"),
    }} />);
    const buttons = Array.from(host.querySelectorAll("button")).filter(button => button.textContent === "Read");
    expect(buttons).toHaveLength(4);
    await React.act(async () => { for (const button of buttons) button.click(); });
    expect(dispatch.mock.calls).toEqual(["full", "sample", "purchase", "loan"].flatMap(id => [
        [dialogActions.closeRequest.build()], [readerActions.openRequest.build(id)],
    ]));
    expect(shell.openExternal).not.toHaveBeenCalled();
});

test("ready holds and untyped revoke links stay in the originating catalog", async () => {
    const loan = { url: catalog + "/collect", type: ContentType.Opds2, properties: { availabilityState: OPDSAvailabilityEnum.Ready } };
    const revoke = { url: catalog + "/return", rel: "http://librarysimplified.org/terms/rel/revoke" };
    await render(<OpdsControls opdsPublicationView={{ ...book, borrowLinks: [loan], revokeLoanLinks: [revoke] }} />);
    expect(host.textContent).toContain("Ready");
    const buttons = Array.from(host.querySelectorAll("button"));
    expect(buttons.map(button => button.textContent.trim())).toEqual(["Borrow publication", "Revoke loan"]);
    for (const button of buttons) await React.act(async () => button.click());
    const destinations = mockHistoryPush.mock.calls.map(([location]) => parseOpdsBrowserRoute(location.pathname));
    expect(destinations).toEqual([loan.url, revoke.url].map(url => expect.objectContaining({ rootFeedIdentifier: "local", url })));
    expect(shell.openExternal).not.toHaveBeenCalled();
});

test("a loan with missing publication data offers a retry and returns the acquired edition in place", async () => {
    const dispatch = jest.spyOn(store, "dispatch");
    const loan = { url: catalog + "/loan", type: ContentType.Opds2Pub };
    const unsupported = { url: catalog + "/adobe", type: ContentType.Opds2Pub, properties: {
        indirectAcquisitionTypes: { top: "application/vnd.adobe.adept+xml", child: "application/epub+zip" },
    } };
    await render(<OpdsControls opdsPublicationView={{
        ...book, borrowLinks: [unsupported, loan, { ...unsupported, url: catalog + "/other" }],
    }} />);
    const buttons = Array.from(host.querySelectorAll("button"));
    expect(buttons.map(button => button.disabled)).toEqual([false, true, true]);
    const submit = buttons[0];
    const requests = () => dispatch.mock.calls.map(([action]) => action)
        .filter(action => action.type === apiActions.request.ID) as apiActions.request.TAction[];
    const respond = async (publications: IOpdsPublicationView[]) => {
        const request = requests().at(-1);
        expect(request.payload).toEqual([loan.url]);
        await React.act(async () => { store.dispatch(apiActions.result.build(request.meta.api, {
            isSuccess: true, contentType: ContentType.Opds2Pub, data: { opds: { publications } },
        })); });
    };
    await React.act(async () => { submit.click(); submit.click(); });
    expect(requests()).toHaveLength(1);
    expect(submit.disabled).toBe(true);
    await respond([]);
    expect(host.querySelector("[role=\"alert\"]").textContent).toBeTruthy();
    expect(submit.disabled).toBe(false);
    await React.act(async () => submit.click());
    expect(requests()).toHaveLength(2);
    expect(host.querySelector("[role=\"alert\"]")).toBeNull();
    const edition = { ...book, openAccessLinks: [{ url: catalog + "/edition.epub" }] };
    await respond([edition]);
    expect(store.getState().dialog.data).toEqual({ publication: edition });
    expect(shell.openExternal).not.toHaveBeenCalled();
});
