import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BrowserResult } from "readium-desktop/renderer/library/components/opds/BrowserResult";
import { GridView } from "readium-desktop/renderer/library/components/utils/GridView";
import type { IOpdsPublicationView } from "readium-desktop/common/views/opds";

jest.mock("readium-desktop/renderer/assets/styles/components/catalogs.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/columns.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/global.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/publicationView.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/components/hoc/translator", () => ({ withTranslator: (component: unknown) => component }));
jest.mock("readium-desktop/renderer/common/redux/api/api", () => ({}));
jest.mock("readium-desktop/renderer/common/components/Loader", () => (): null => null);
jest.mock("readium-desktop/renderer/library/opds/route", () => ({}));
jest.mock("readium-desktop/renderer/library/components/publication/PublicationCard", () =>
    ({ publicationViewMaybeOpds }: { publicationViewMaybeOpds: IOpdsPublicationView }) =>
        <button>{publicationViewMaybeOpds.documentTitle}</button>);
jest.mock("readium-desktop/renderer/library/components/utils/Slider", () => (): null => null);
jest.mock("readium-desktop/renderer/library/components/opds/AuthenticationForm", () => ({}));
jest.mock("readium-desktop/renderer/library/components/opds/ExternalAuthentication", () => ({}));
jest.mock("readium-desktop/renderer/library/components/opds/EntryList", () => (): null => null);
jest.mock("readium-desktop/renderer/library/components/opds/EntryPublicationList", () => (): null => null);
jest.mock("readium-desktop/renderer/library/components/opds/Entry", () =>
    ({ entry }: { entry: { title: string; url: string } }) => <a href={entry.url}>{entry.title}</a>);

function render(opds: object) {
    const Component = BrowserResult as unknown as React.ComponentType<Record<string, unknown>>;
    const result = { isSuccess: true, contentType: "application/opds+json", data: { opds } };
    const html = renderToStaticMarkup(<Component __={(key: string) => key} browserData={{ result }} />);
    return JSDOM.fragment(html);
}

test("OPDS groups expose named section headings for links and navigation without inventing empty headings", () => {
    const online = Object.getOwnPropertyDescriptor(navigator, "onLine");
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    try {
        const groups = render({ groups: [
            { title: "Books", publications: [{}], selfLink: { title: "", url: "/books" } },
            { title: "Explore", navigation: [{}] },
            { title: "   ", publications: [{}] },
            { title: "No content" },
        ] });
        expect(Array.from(groups.querySelectorAll("h2"), heading => heading.textContent)).toEqual(["Books", "Explore"]);
        expect(groups.querySelector("h2 a")?.getAttribute("href")).toBe("/books");
        const facets = render({ publications: [{}], facets: [{ title: "Genre" }, { title: "" }] });
        expect(Array.from(facets.querySelectorAll("h2"), heading => heading.textContent)).toEqual(["Genre"]);
        for (const result of [groups, facets]) {
            for (const section of result.querySelectorAll("section")) {
                const heading = section.querySelector("h2");
                if (heading) {
                    expect(result.getElementById(section.getAttribute("aria-labelledby"))).toBe(heading);
                } else {
                    expect(section.hasAttribute("aria-labelledby")).toBe(false);
                }
            }
        }
        expect(render({}).querySelector("h2")?.textContent).toBe("opds.empty");
    } finally {
        if (online) Object.defineProperty(navigator, "onLine", online);
        else Reflect.deleteProperty(navigator, "onLine");
    }
});

test("the OPDS grid lists the current publications without exposing empty layout placeholders", () => {
    const publications = ["First", "Second"].map(documentTitle => ({ documentTitle, workIdentifier: documentTitle }));
    const grid = JSDOM.fragment(renderToStaticMarkup(
        <GridView normalOrOpdsPublicationViews={publications as IOpdsPublicationView[]} isOpdsView />,
    ));
    const items = grid.querySelectorAll('ul > li:not([aria-hidden="true"])');
    expect(Array.from(items, item => item.querySelector("button")?.textContent)).toEqual(["First", "Second"]);
});
