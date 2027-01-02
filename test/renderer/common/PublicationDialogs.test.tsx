import "reflect-metadata";
import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { shell } from "electron";
import * as React from "react";
import type { Root } from "react-dom/client";
import { Provider } from "react-redux";
import { combineReducers, createStore, type Store } from "redux";

import { StatusEnum } from "@r2-lcp-js/parser/epub/lsd";
import { DialogTypeName } from "readium-desktop/common/models/dialog";
import { ReadiumEpubProfile } from "readium-desktop/common/readium/positions";
import { annotationActions, apiActions, dialogActions, lcpActions } from "readium-desktop/common/redux/actions";
import { dialogReducer } from "readium-desktop/common/redux/reducers/dialog";
import { locatorInitialState } from "readium-desktop/common/redux/states/locatorInitialState";
import { EDrawType, type INoteState, NOTE_DEFAULT_COLOR_OBJ } from "readium-desktop/common/redux/states/renderer/note";
import { setLocale, translator } from "readium-desktop/common/services/translator";
import type { PublicationView } from "readium-desktop/common/views/publication";
import { logEvent } from "readium-desktop/renderer/common/analytics";
import type { IProps } from "readium-desktop/renderer/common/components/dialog/publicationInfos/publicationInfoContent";
import { apiReducer } from "readium-desktop/renderer/common/redux/reducers/api";
import { importAnnotationReducer } from "readium-desktop/renderer/common/redux/reducers/importAnnotation";
import { TranslatorContext } from "readium-desktop/renderer/common/translator.context";
import { installLibraryDom } from "../library/libraryDom";

jest.mock("electron", () => ({ shell: { openExternal: jest.fn() } }));
jest.mock("readium-desktop/renderer/common/analytics", () => ({ logEvent: jest.fn() }));
jest.mock("readium-desktop/renderer/library/components/dialog/FileImport", () => (): null => null);
jest.mock("readium-desktop/renderer/assets/images/opds-cover-broken.png", () => "assets/opds-cover-broken.png");
for (const stylesheet of [
    "bookDetailsDialog", "publicationInfos", "global", "components/inputs", "components/buttons",
    "components/catalogs", "components/modals", "components/publications", "components/spinnerContainer", "components/alert.modals",
]) jest.doMock("readium-desktop/renderer/assets/styles/" + stylesheet + ".scss", () => ({}));

let restoreDom: () => void;
const reducer = combineReducers({
    dialog: dialogReducer, importAnnotations: importAnnotationReducer, i18n: () => ({ locale: "en" }), api: apiReducer,
});
let store: Store<ReturnType<typeof reducer>>;
let DialogManager: React.ComponentType;
let ImportAnnotationsDialog: typeof import("readium-desktop/renderer/common/components/ImportAnnotationsDialog").ImportAnnotationsDialog;
let PublicationInfoContent: React.ComponentType<IProps>;
let root: Root;

beforeAll(async () => {
    await setLocale("en");
    restoreDom = installLibraryDom();
    document.body.append(document.createElement("main"));
    // React Aria and DOMPurify detect the browser environment on first import.
    DialogManager = jest.requireActual<{ default: React.ComponentType }>(
        "readium-desktop/renderer/library/components/dialog/DialogManager").default;
    ({ ImportAnnotationsDialog } = jest.requireActual<{ ImportAnnotationsDialog: typeof ImportAnnotationsDialog }>(
        "readium-desktop/renderer/common/components/ImportAnnotationsDialog"));
    PublicationInfoContent = jest.requireActual<{ PublicationInfoContent: React.ComponentType<IProps> }>(
        "readium-desktop/renderer/common/components/dialog/publicationInfos/publicationInfoContent").PublicationInfoContent;
});

beforeEach(() => {
    store = createStore(reducer);
    root = jest.requireActual<typeof import("react-dom/client")>("react-dom/client").createRoot(document.querySelector("main"));
    jest.mocked(shell.openExternal).mockResolvedValue(undefined);
});

afterEach(async () => {
    jest.useRealTimers();
    await React.act(async () => root?.unmount());
    jest.restoreAllMocks();
    jest.clearAllMocks();
});

afterAll(() => restoreDom());

const publication: PublicationView = {
    identifier: "local-book", documentTitle: "Library book", publicationTitle: "Library book", publicationSubTitle: "",
    authorsLangString: ["Test author"], readingFinished: false, isOpenable: true, cover: { coverUrl: "https://books.test/art.jpg" },
};

async function render(child: React.ReactElement) {
    await React.act(async () => root.render(
        <Provider store={store}><TranslatorContext.Provider value={translator}>{child}</TranslatorContext.Provider></Provider>,
    ));
}

async function click(element: Element) {
    await React.act(async () => {
        element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
        element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 }));
        element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    });
}

async function showNoteImport(owner: string) {
    const note: INoteState = {
        uuid: "new", index: 0, group: "annotation", created: 1, color: NOTE_DEFAULT_COLOR_OBJ, drawType: EDrawType.underline,
    };
    store.dispatch(annotationActions.importTriggerModal.build({
        winId: owner, annotationsList: [note], annotationsConflictListOlder: [],
        annotationsConflictListNewer: [{ ...note, uuid: "conflict", index: 1 }],
    }));
    const dispatch = jest.spyOn(store, "dispatch");
    await render(<ImportAnnotationsDialog winId="reader" publicationView={publication}>
        <button>Import notes</button>
    </ImportAnnotationsDialog>);
    return dispatch;
}

test.skip.each([
    ["Import all notes", "importAll"],
    ["Import only conflict-free notes", "importNoConflict"],
    ["Cancel", "abort"],
] as const)("TODO #4315: %s closes the import prompt with exactly one decision, even on unmount", async (label, decision) => {
    const dispatch = await showNoteImport("reader");
    const dialog = document.querySelector("[role=alertdialog]");
    expect(dialog.textContent).toContain("Conflict(s): 1 newer note");
    await click(Array.from(dialog.querySelectorAll("button")).find(button => button.textContent.trim() === label));
    expect(store.getState().importAnnotations.open).toBe(false);
    await render(<></>);
    expect(dispatch.mock.calls).toEqual([[annotationActions.importConfirmOrAbort.build(decision)]]);
});

test("the owning window displays import conflicts and aborts an undecided import on unmount", async () => {
    const dispatch = await showNoteImport("reader");
    expect(document.querySelector("[role=alertdialog]").textContent).toContain("Conflict(s): 1 newer note");
    await render(<></>);
    expect(dispatch.mock.calls).toEqual([[annotationActions.importConfirmOrAbort.build("abort")]]);
    expect(store.getState().importAnnotations.open).toBe(false);
});

test.skip("TODO #4315: unmounting another window leaves the import prompt open", async () => {
    const dispatch = await showNoteImport("other");
    expect(document.querySelector("[role=alertdialog]")).toBeNull();
    await render(<></>);
    expect(dispatch).not.toHaveBeenCalled();
    expect(store.getState().importAnnotations.open).toBe(true);
});

const prompt = (message?: string, href?: string, title?: string) =>
    dialogActions.openRequest.build(DialogTypeName.LcpAuthentication, {
        publicationView: publication, hint: "Your library card", message, urlHint: { href, title },
    });

async function enterPassphrase(input: HTMLInputElement, value: string) {
    await React.act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function showPrompt(action: ReturnType<typeof prompt>) {
    const dispatch = jest.spyOn(store, "dispatch");
    store.dispatch(action);
    await render(<DialogManager />);
    const attempts = () => dispatch.mock.calls.map(([entry]) => entry)
        .filter(entry => entry.type === lcpActions.unlockPublicationWithPassphrase.ID);
    return { input: document.querySelector<HTMLInputElement>("#passphrase"), attempts };
}

test("showing and hiding the passphrase preserves the entered value without unlocking", async () => {
    const { input: initial, attempts } = await showPrompt(prompt());
    expect(document.activeElement).toBe(initial);
    expect(document.body.textContent).toContain("Your library card");
    await enterPassphrase(initial, "first attempt");
    await click(document.querySelector("button[aria-label=\"Show passphrase\"]"));
    expect(initial.type).toBe("text");
    expect(initial.value).toBe("first attempt");
    await click(document.querySelector("button[aria-label=\"Hide passphrase\"]"));
    expect(initial.type).toBe("password");
    expect(initial.value).toBe("first attempt");
    expect(attempts()).toHaveLength(0);
});

test.skip("TODO #4317: a rejected passphrase reopens masked and focused, and retry submits only the replacement", async () => {
    const { input: initial, attempts } = await showPrompt(prompt());
    await enterPassphrase(initial, "first attempt");
    await click(document.querySelector("button[type=\"submit\"]"));
    const unlock = lcpActions.unlockPublicationWithPassphrase;
    expect(attempts()).toEqual([unlock.build(publication.identifier, "first attempt")]);
    expect(store.getState().dialog.open).toBe(false);

    await React.act(async () => { store.dispatch(prompt("Please try again")); });
    const retry = document.querySelector<HTMLInputElement>("#passphrase");
    expect(document.body.textContent).toContain("Please try again");
    expect(document.activeElement).toBe(retry);
    expect(retry.type).toBe("password");
    expect(retry.value).toBe("");
    await enterPassphrase(retry, "new phrase");
    await React.act(async () => retry.form.requestSubmit());
    expect(store.getState().dialog.open).toBe(false);
    expect(attempts()).toEqual([
        unlock.build(publication.identifier, "first attempt"), unlock.build(publication.identifier, "new phrase"),
    ]);
});

test("help tolerates an unavailable browser and retries without losing the entered value", async () => {
    const href = "https://library.test/help";
    const { input, attempts } = await showPrompt(prompt("Invalid passphrase", href));
    await enterPassphrase(input, "unfinished entry");
    const failure = new Error("No default browser");
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    jest.mocked(shell.openExternal).mockRejectedValueOnce(failure);
    const help = document.querySelector("form > a");
    expect(help.textContent).toContain("Forgot your passphrase?");
    jest.useFakeTimers();
    await click(help);
    expect(log).toHaveBeenCalledWith(failure);
    await click(help);
    await React.act(async () => jest.advanceTimersByTimeAsync(500));
    jest.useRealTimers();
    expect(shell.openExternal).toHaveBeenNthCalledWith(2, href);
    expect(logEvent).toHaveBeenCalledTimes(1);
    expect(logEvent).toHaveBeenCalledWith("lcp_help");
    expect(input.value).toBe("unfinished entry");
    await click(document.querySelector("details summary"));
    expect(document.querySelector("details").open).toBe(true);
    await click(document.querySelector("details a"));
    expect(shell.openExternal).toHaveBeenLastCalledWith("https://www.edrlab.org/readium-lcp/");
    expect(attempts()).toHaveLength(0);
});

test.skip("TODO #4317: Cancel closes the passphrase dialog without submitting the form", async () => {
    const { input, attempts } = await showPrompt(prompt("Invalid passphrase"));
    await enterPassphrase(input, "unfinished entry");
    await click(Array.from(document.querySelectorAll("form button")).find(button => button.textContent === "Cancel"));
    expect(store.getState().dialog.open).toBe(false);
    expect(attempts()).toHaveLength(0);
});

test("a non-web support link never leaves Thorium and Escape dismisses the prompt", async () => {
    const { attempts } = await showPrompt(prompt(undefined, "mailto:help@example.test", "Ask a librarian"));
    const support = document.querySelector("form > a");
    expect(support.textContent).toBe("Ask a librarian");
    jest.useFakeTimers();
    await click(support);
    await React.act(async () => jest.advanceTimersByTimeAsync(500));
    jest.useRealTimers();
    expect(shell.openExternal).not.toHaveBeenCalled();
    await React.act(async () => {
        document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(store.getState().dialog.open).toBe(false);
    expect(attempts()).toHaveLength(0);
    await React.act(async () => {
        store.dispatch(dialogActions.openRequest.build(DialogTypeName.PublicationInfoLib, { publicationIdentifier: publication.identifier }));
    });
    expect(document.querySelector("#passphrase")).toBeNull();
    expect(document.body.textContent).not.toContain("Your library card");
});

async function showInfo(props: Partial<IProps>) {
    await render(<PublicationInfoContent
        publicationViewMaybeOpds={publication}
        r2Publication={undefined}
        manifestUrlR2Protocol={undefined}
        handleLinkUrl={undefined}
        TagManagerComponent={() => <></>}
        focusWhereAmI={false}
        pdfPlayerNumberOfPages={undefined}
        divinaNumberOfPages={undefined}
        divinaContinousEqualTrue={false}
        readerReadingLocation={undefined}
        closeDialogCb={() => {}}
        {...props}
    />);
}

test("EPUB details recover a blank page label and a position-only locator, then navigate using the current heading", async () => {
    const events: string[] = [];
    const headings = [
        { level: 3, id: "spruce", txt: "" }, { level: 3, id: "oak", txt: "Oak" },
        { level: 2, id: "trees", txt: "Trees" }, { level: 1, id: undefined, txt: "Botany" },
    ];
    await showInfo({
        r2Publication: {
            Metadata: { ConformsTo: [ReadiumEpubProfile] },
            Spine: [{ Href: "cover.xhtml" }, { Href: "plants.xhtml", Properties: { Archive: { EntryLength: 4096 } } }],
            PageList: [{ Href: "plants.xhtml#p42", Title: "XLII" }],
        } as IProps["r2Publication"],
        readerReadingLocation: {
            ...locatorInitialState, locator: { href: "plants.xhtml#old", title: "Plants", locations: { position: 4 } },
            epubPage: " ", epubPageID: "p42", headings,
        },
        manifestUrlR2Protocol: "https://books.test/read/manifest.json",
        focusWhereAmI: true,
        closeDialogCb: () => { events.push("closed"); },
        handleLinkUrl: url => { events.push(new URL(url).href); },
    });
    expect(document.activeElement.textContent.trim()).toBe("Progression");
    const section = document.activeElement.closest("section");
    expect(section.textContent).toContain("2/2 (Plants) [50%]");
    expect(section.textContent).toContain("Current page: XLII");
    const summary = section.querySelector("summary");
    expect(summary.textContent).toContain("Botany / h2 Trees / h3 [spruce]");
    expect(summary.textContent).not.toContain("Oak");
    await click(summary);
    expect(section.querySelector("details").open).toBe(true);
    const links = Array.from(section.querySelectorAll("a"));
    expect(links.map(link => link.textContent)).toEqual(["Botany", "Trees", "Oak", "[spruce]"]);
    await click(links[3]);
    expect(events).toEqual(["closed", "https://books.test/read/plants.xhtml#spruce"]);
    expect(headings.map(heading => heading.txt)).toEqual(["", "Oak", "Trees", "Botany"]);
});

test("PDF details use the stored location and manifest until live page information arrives", async () => {
    const saved = { ...locatorInitialState, locator: { href: "3", locations: { progression: 0.1 } } };
    const book = {
        ...publication, lastReadingLocation: saved,
        r2PublicationJson: { metadata: { title: "PDF book" }, readingOrder: [{ href: "book.pdf", type: "application/pdf" }] },
    };
    await showInfo({ publicationViewMaybeOpds: book });
    const progression = document.querySelector(".publicationInfo-progressionWrapper");
    expect(progression.textContent).toContain("Current page: 3");
    expect(progression.textContent).not.toContain("%");
    const withCount = { ...book, r2PublicationJson: { ...book.r2PublicationJson, metadata: { title: "PDF book", numberOfPages: 6 } } };
    await showInfo({ publicationViewMaybeOpds: withCount });
    expect(progression.textContent).toContain("Current page: 3/6");
    expect(progression.textContent).toContain("50%");
    await showInfo({
        publicationViewMaybeOpds: withCount, pdfPlayerNumberOfPages: 8,
        readerReadingLocation: { ...saved, locator: { ...saved.locator, href: "6" } },
    });
    expect(progression.textContent).toContain("Current page: 6/8");
    expect(progression.textContent).toContain("75%");
});

test("a fixed-layout EPUB uses the spine when positions are missing and drops the stale page after a revision", async () => {
    const r2Publication = {
        Metadata: { Rendition: { Layout: "fixed" } },
        Spine: ["front.xhtml", "map.xhtml", "back.xhtml"].map(Href => ({ Href })),
    } as IProps["r2Publication"];
    const saved = { ...locatorInitialState, locator: { href: "map.xhtml", locations: { progression: 0.1 } } };
    await showInfo({ r2Publication, readerReadingLocation: saved });
    expect(document.body.textContent).toContain("Current page: 2/3");
    expect(document.body.textContent).toContain("67%");
    await showInfo({
        r2Publication: { ...r2Publication, Spine: r2Publication.Spine.filter(({ Href }) => Href !== "map.xhtml") } as IProps["r2Publication"],
        readerReadingLocation: saved,
    });
    expect(document.body.textContent).not.toContain("Current page:");
    expect(document.body.textContent).not.toContain("67%");
    expect(document.querySelector("h2").textContent).toBe(publication.documentTitle);
});

test("Divina details switch from player pages to spine progression for continuous scrolling", async () => {
    const comic = {
        r2Publication: {
            Metadata: { RDFType: "https://schema.org/ComicStory" },
            Spine: ["a", "b", "c", "d"].map(Href => ({ Href })),
        } as IProps["r2Publication"],
        readerReadingLocation: { ...locatorInitialState, locator: { href: "c", locations: { position: 1, progression: 0.75 } } },
        divinaNumberOfPages: 9,
    };
    await showInfo({
        r2Publication: { Metadata: comic.r2Publication.Metadata } as IProps["r2Publication"],
        readerReadingLocation: comic.readerReadingLocation,
    });
    expect(document.querySelector("h2").textContent).toBe(publication.documentTitle);
    expect(document.querySelector(".publicationInfo-progressionWrapper")).toBeNull();
    await showInfo({
        r2Publication: { Metadata: comic.r2Publication.Metadata, Spine: [] } as IProps["r2Publication"],
        readerReadingLocation: comic.readerReadingLocation,
    });
    const progression = document.querySelector(".publicationInfo-progressionWrapper");
    expect(progression.textContent).toContain("Current page: 2");
    expect(progression.textContent).not.toContain("Current page: 2/");
    expect(progression.textContent).toContain("75%");
    await showInfo(comic);
    expect(document.body.textContent).toContain("Current page: 2/9");
    await showInfo({ ...comic, divinaContinousEqualTrue: true });
    expect(document.body.textContent).toContain("Current page: 3/4");
    expect(document.body.textContent).toContain("75%");
});

test("an audiobook without a track duration keeps its metadata and recovers when the player supplies totals", async () => {
    const view = { ...publication, duration: 3600, nbOfTracks: 5 };
    const location: IProps["readerReadingLocation"] = {
        ...locatorInitialState, locator: { href: "track4.mp3", locations: { progression: 0.25, position: 0.625 } },
        audioPlaybackInfo: { ...locatorInitialState.audioPlaybackInfo, globalTime: 2250, globalDuration: undefined },
    };
    await showInfo({ publicationViewMaybeOpds: view, readerReadingLocation: location });
    expect(document.body.textContent).toContain("Duration: 01:00:00");
    const section = document.querySelector(".publicationInfo-progressionWrapper");
    expect(section.textContent.trim()).toBe("Progression");
    await showInfo({
        publicationViewMaybeOpds: view,
        readerReadingLocation: { ...location, audioPlaybackInfo: { ...location.audioPlaybackInfo, globalDuration: 3600 } },
    });
    expect(section.textContent).toContain("63% [00:37:30 / 01:00:00]");
});

test("a scheduled loan drops the start countdown once available and switches to one day remaining", async () => {
    jest.useFakeTimers({ now: new Date("2025-03-03T12:00:00Z") });
    const lcp: PublicationView["lcp"] = {
        provider: "https://library.test", issued: "2025-02-01T12:00:00Z", textHint: "Your card",
        rights: { start: "2025-03-05T12:00:00Z", end: "2025-03-06T12:00:00Z" },
    };
    await showInfo({ publicationViewMaybeOpds: { ...publication, lcp } });
    expect(document.body.textContent).toContain("Start: 2 days");
    expect(document.body.textContent).toContain("Remaining time: 3 days");
    jest.setSystemTime(new Date(lcp.rights.start));
    await showInfo({ publicationViewMaybeOpds: { ...publication, lcp } });
    expect(document.body.textContent).not.toContain("Start:");
    expect(document.body.textContent).toContain("Remaining time: 1 day (");
});

test("expired and renewed loan details update rights, print history and remaining time without stale warnings", async () => {
    jest.useFakeTimers({ now: new Date("2025-03-03T12:00:00Z") });
    const issued = "2025-02-01T12:00:00Z";
    const lcp: PublicationView["lcp"] = {
        provider: "https://library.test", issued, textHint: "Your card",
        rights: { copy: 0, print: 3, end: "2025-03-02T12:00:00Z" },
        lsd: { statusUrl: "https://library.test/status", lsdStatus: {
            id: "test", links: [], message: "", status: StatusEnum.Expired, updated: { license: issued, status: issued },
        } },
    };
    await showInfo({ publicationViewMaybeOpds: { ...publication, lcp, lcpRightsPrints: [2, 4] } });
    expect(document.body.textContent).toContain("LCP license is expired");
    expect(document.body.textContent).toContain("Remaining time: Loan expired");
    expect(document.body.textContent).toContain("Copied characters: 0");
    expect(document.body.textContent).toMatch(/Printed pages: 2 \/ 3\s+\[2,4\]/);
    await showInfo({ publicationViewMaybeOpds: {
        ...publication, lcpRightsCopies: 12, lcp: {
            ...lcp, lsd: undefined, rights: { copy: 50, print: 0, end: "2025-03-03T12:30:01Z" },
        },
    } });
    expect(document.body.textContent).not.toContain("expired");
    expect(document.body.textContent).toContain("Remaining time: 00:30:01");
    expect(document.body.textContent).toContain("Copied characters: 12 / 50");
    expect(document.body.textContent).toContain("Printed pages: 0");
    expect(document.body.textContent).not.toContain("[2,4]");
});

test.each(["A", "AAA"])("legacy EPUB metadata reports WCAG level %s and opens each certification link independently", async level => {
    const certifier = "https://books.test/accessibility";
    const credential = "https://books.test/credential";
    const report = "https://books.test/report";
    await showInfo({ publicationViewMaybeOpds: {
        ...publication,
        a11y_conformsTo: ["http://www.idpf.org/epub/a11y/accessibility-20170105.html#wcag-" + level.toLowerCase()],
        a11y_certifiedBy: ["Test organization", certifier],
        a11y_certifierCredential: ["Accessibility specialist", credential],
        a11y_certifierReport: [report],
    } });
    const details = document.querySelector("details");
    await click(details.querySelector("summary"));
    expect(details.open).toBe(true);
    const claims = Array.from(details.querySelectorAll("li")).map(item => item.textContent);
    expect(claims).toContain("This publication claims to meet EPUB Accessibility 1.0 WCAG 2.0 Level " + level);
    expect(details.textContent).toContain("Test organization");
    expect(details.textContent).toContain("Accessibility specialist");
    const links = Array.from(details.querySelectorAll("a"));
    expect(links.map(link => link.title)).toEqual([certifier, credential, report]);
    jest.mocked(shell.openExternal).mockRejectedValueOnce(new Error("No default browser"));
    for (const link of links) await click(link);
    expect(jest.mocked(shell.openExternal).mock.calls).toEqual([[certifier], [credential], [report]]);
    expect(details.open).toBe(true);
    expect(document.location.href).toBe("http://localhost/");
});

test("switching books ignores stale remote positions and retry starts a fresh service check", async () => {
    const dispatch = jest.spyOn(store, "dispatch");
    const view = (identifier: string) => showInfo({
        publicationViewMaybeOpds: { ...publication, identifier, progressionLink: { url: "https://books.test/" + identifier } },
    });
    const status = () => document.querySelector("[role=\"status\"]").textContent;
    const requests = () => dispatch.mock.calls.map(([action]) => action)
        .filter(action => action.type === apiActions.request.ID) as apiActions.request.TAction[];
    const ready = { status: "ready", document: { progression: 0.25, device: { name: "Tablet" } } };
    await view("first");
    await view("second");
    const [first, second] = requests();
    expect(first.payload).toEqual(["https://books.test/first", "en"]);
    expect(second.payload).toEqual(["https://books.test/second", "en"]);
    await React.act(async () => { store.dispatch(apiActions.result.build(first.meta.api, ready)); });
    expect(status()).toContain("checking service");
    expect(status()).not.toContain("Tablet");
    await React.act(async () => { store.dispatch(apiActions.result.build(second.meta.api, { status: "unavailable" })); });
    expect(status()).toContain("service unavailable");
    await showInfo({});
    expect(status()).toContain("Not enabled");
    await view("second");
    expect(status()).toContain("checking service");
    const retry = requests()[2];
    expect(retry.meta.api.requestId).not.toBe(second.meta.api.requestId);
    await React.act(async () => { store.dispatch(apiActions.result.build(retry.meta.api, ready)); });
    expect(status()).toContain("Remote progress: 25% (Tablet)");
});

test("RTL catalog details preserve language, contributor keyboard links and accessible cover enlargement", async () => {
    const author = { nameLangString: "المؤلف", link: [{ url: "https://books.test/author" }] };
    const navigate = jest.fn();
    await showInfo({
        publicationViewMaybeOpds: {
            documentTitle: "الكتاب", languages: ["ar"], baseUrl: "https://books.test",
            cover: { coverLinks: [{ url: publication.cover.coverUrl }], thumbnailLinks: [] },
            authorsLangString: [author], publishersLangString: [{ nameLangString: "الناشر", link: [] }],
            description: "<em>الوصف</em>", numberOfPages: 42, a11y_accessMode: ["textual"],
            a11y_accessibilitySummary: "<b style=\"font-size: 80px\">الملخص</b>",
        },
        onClickLinkCb: contributor => () => navigate(contributor),
    });
    const title = document.querySelector("h2");
    expect(title.textContent).toBe("الكتاب");
    expect(title.lang).toBe("ar");
    expect(title.dir).toBe("rtl");
    expect(document.querySelector("em").parentElement.dir).toBe("rtl");
    const link = document.querySelector<HTMLAnchorElement>("a[tabindex]");
    expect(link.textContent).toBe(author.nameLangString);
    await React.act(async () => {
        link.focus();
        link.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    });
    expect(navigate).toHaveBeenCalledWith(author);
    await click(document.querySelector("details summary"));
    const summary = document.querySelector("details b");
    expect(summary.textContent).toBe("الملخص");
    expect(summary.hasAttribute("style")).toBe(false);
    await click(document.querySelector("button[aria-label=\"Enlarge cover image\"]"));
    const enlarged = document.querySelector<HTMLImageElement>("[role=\"dialog\"] img");
    expect(enlarged.src).toBe(publication.cover.coverUrl);
    expect(enlarged.alt).toBe("cover image");
    await click(document.querySelector("[role=\"dialog\"] button"));
    expect(document.querySelector("[role=\"dialog\"]")).toBeNull();
    expect(title.isConnected).toBe(true);
});
