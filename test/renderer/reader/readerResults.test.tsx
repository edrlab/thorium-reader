import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Provider } from "react-redux";
import { createStore } from "redux";

import { locatorInitialState } from "readium-desktop/common/redux/states/locatorInitialState";
import { EDrawType, INoteState, NOTE_DEFAULT_COLOR_OBJ } from "readium-desktop/common/redux/states/renderer/note";
import { TranslatorContext } from "readium-desktop/renderer/common/translator.context";
import { AnnotationCard } from "readium-desktop/renderer/reader/components/ReaderMenu/AnnotationCard";
import { BookmarkCard } from "readium-desktop/renderer/reader/components/ReaderMenu/BookmarkCard";
import ReaderMenuSearch from "readium-desktop/renderer/reader/components/ReaderMenuSearch";

jest.mock("readium-desktop/renderer/assets/styles/components/annotations.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/bookmarks.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/dropdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/popoverDialog.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/tags.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/github-markdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/reader-app.scss", () => ({}));
jest.mock("readium-desktop/common/redux/actions", () => ({}));
jest.mock("readium-desktop/renderer/common/analytics", () => ({}));
jest.mock("readium-desktop/renderer/common/hooks/useReaderConfig", () => ({ useReaderConfig: () => "full" }));
jest.mock("readium-desktop/renderer/common/marked/marked", () => ({}));
jest.mock("readium-desktop/renderer/reader/redux/actions", () => ({}));
jest.mock("readium-desktop/renderer/reader/components/AnnotationEdit", () => ({}));
jest.mock("readium-desktop/renderer/reader/components/BookmarkEdit", () => ({}));
jest.mock("readium-desktop/renderer/reader/components/ReaderMenu/ReaderMenu", () => ({ computeProgression: () => 0 }));
jest.mock("readium-desktop/renderer/reader/createStore", () => ({}));

function renderResults(content: React.ReactNode) {
    const href = "chapter.xhtml";
    const store = createStore(() => ({
        i18n: { locale: "en" },
        reader: { info: { r2Publication: { Metadata: { Language: ["he"] }, Spine: [{ Href: href, Title: "Chapter" }] } } },
        search: {
            foundArray: [
                { href, cleanBefore: "prefix ", cleanText: "a < b", cleanAfter: " suffix" },
                { href, cleanBefore: "before ", cleanText: "a & b", cleanAfter: " after" },
            ],
        },
    }));
    const translate = (key: string) => key;
    const translator = { __: translate, translate } as React.ContextType<typeof TranslatorContext>;
    return new JSDOM(renderToStaticMarkup(
        <Provider store={store}>
            <TranslatorContext.Provider value={translator}>{content}</TranslatorContext.Provider>
        </Provider>,
    ));
}

test("search marks only the matched text and preserves the surrounding excerpt in a flat list", () => {
    const dom = renderResults(<ReaderMenuSearch dockedMode focusMainAreaLandmarkAndCloseMenu={jest.fn()} />);
    try {
        const doc = dom.window.document;
        const results = doc.querySelectorAll('ul > li > [role="link"][tabindex="0"]');
        expect(doc.querySelector("li[aria-level]")).toBeNull();
        expect(Array.from(results, (result) => result.querySelector("mark")?.textContent)).toEqual(["a < b", "a & b"]);
        expect(results[0].textContent).toBe("...prefix a < b suffix...");
        expect(results[0].querySelector('span[lang="he"][dir="auto"] mark')?.textContent).toBe("a < b");
    } finally {
        dom.window.close();
    }
});

test("note and bookmark metadata includes localized prefixes, including 0% progress, without repeating PDF page labels", () => {
    const note: INoteState = {
        uuid: "note", index: 1, group: "annotation", tags: ["Algebra"], created: new Date(2026, 1, 3).getTime(),
        creator: { name: "Ada", id: "ada", urn: "urn:example:ada", type: "Person" },
        color: NOTE_DEFAULT_COLOR_OBJ, drawType: EDrawType.underline, locatorExtended: locatorInitialState,
    };
    const props = {
        isEdited: false, triggerEdition: jest.fn(), setTagFilter: jest.fn(), setCreatorFilter: jest.fn(), createCardRef: () => jest.fn(),
        goToLocator: jest.fn(), goToPdfAnnotation: jest.fn(), isSelected: false,
    };
    const dom = renderResults(<ul>
        <BookmarkCard {...props} bookmark={{ ...note, uuid: "bookmark", group: "bookmark", drawType: EDrawType.bookmark }} />
        <AnnotationCard {...props} annotation={note} />
        <AnnotationCard {...props} annotation={{
            ...note, uuid: "pdf", locatorExtended: undefined, tags: [],
            pdfAnnotation: { type: "pdf-text-highlight", page: 7, rects: [], quote: "PDF" },
        }} />
    </ul>);
    try {
        const doc = dom.window.document;
        const [bookmark, annotation, pdf] = doc.querySelectorAll("li");
        expect(doc.querySelector("div[aria-label], svg:not([aria-hidden=true])")).toBeNull();
        for (const card of [bookmark, annotation]) {
            const buttons = Array.from(card.querySelectorAll("button"), button => button.textContent);
            expect(buttons).toContain("catalog.tag Algebra");
            expect(buttons).toContain("library.filter.filterBy Ada");
            expect(card.querySelector("a:not([href]), [tabindex='0'][role='button']")).toBeNull();
            const remove = card.querySelector('button[aria-haspopup="dialog"]');
            expect(remove?.getAttribute("aria-label")).toBe("reader.marks.delete");
            expect(remove?.getAttribute("aria-describedby")).toBe(card.querySelector("button")?.id);
            expect(remove?.getAttribute("aria-expanded")).toBe("false");
            expect(card.textContent).toContain("reader.annotations.date 03/02/2026");
            expect(card.textContent).toContain("publication.progression.title 0%");
        }
        expect(pdf.textContent.split("reader.navigation.page")).toHaveLength(2);
        expect(pdf.textContent).toContain("reader.navigation.page 7");
        expect(pdf.textContent).not.toContain("publication.progression.title");
        expect(pdf.textContent).not.toContain("catalog.tag");
    } finally {
        dom.window.close();
    }
});
