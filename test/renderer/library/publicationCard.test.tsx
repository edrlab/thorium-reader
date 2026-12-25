import { beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { setLocale, translator } from "readium-desktop/common/services/translator";
import type { IOpdsContributorView, IOpdsPublicationView } from "readium-desktop/common/views/opds";
import type { PublicationView } from "readium-desktop/common/views/publication";
import { TranslatorContext } from "readium-desktop/renderer/common/translator.context";
import PublicationCard from "readium-desktop/renderer/library/components/publication/PublicationCard";

jest.mock("readium-desktop/renderer/assets/styles/components/publications.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/alert.modals.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/components/Cover", () => (): null => null);
jest.mock("readium-desktop/renderer/common/components/menu/Menu", () =>
    ({ label }: { label: string }) => <button aria-label={label} />);
jest.mock("readium-desktop/renderer/library/components/publication/menu/CatalogMenu", () => (): null => null);
jest.mock("readium-desktop/renderer/library/components/dialog/publicationInfos/PublicationInfo", () => ({
    PublicationInfoOpdsWithRAC: ({ children }: React.PropsWithChildren) => children,
    PublicationInfoOpdsWithRACTrigger: ({ children }: React.PropsWithChildren) => children,
    PublicationInfoOpdsWithRACContent: (): null => null,
}));

beforeAll(async () => { await setLocale("en"); });

test.each(["library", "unavailable", "OPDS"])("%s cards preserve mixed-language names and describe their action", (variant) => {
    const store = createStore(() => ({ i18n: { locale: "ar" }, download: [] as never[] }));
    const title = "رحلة عبر الغابات الساحلية إلى المحيطات البعيدة في الفصول الأربعة";
    const names = [
        { en: "First author", ar: "فاطمة الزهراء عبد الرحمن" },
        { es: "Anne-Marie Fernández-García" },
    ];
    const isOpds = variant === "OPDS";
    const publication: IOpdsPublicationView | PublicationView = isOpds ? {
        baseUrl: "https://example.org/", numberOfPages: 100, catalogLinkView: [],
        languages: ["ar"], documentTitle: title,
        authorsLangString: names.map<IOpdsContributorView>(nameLangString => ({ nameLangString, link: [] })),
    } : {
        identifier: "coastal-forests", readingFinished: false, publicationSubTitle: "",
        isOpenable: variant === "library", documentTitle: "Coastal forests",
        publicationTitle: { en: "Coastal forests", ar: title }, authorsLangString: names,
    };

    const card = JSDOM.fragment(renderToStaticMarkup(
        <Provider store={store}>
            <TranslatorContext.Provider value={translator}>
                <PublicationCard publicationViewMaybeOpds={publication} isOpds={isOpds} />
            </TranslatorContext.Provider>
        </Provider>,
    ));
    const heading = card.querySelector("span[lang=ar][dir=rtl]");
    const byline = `${names[0].ar}, ${names[1].es}`;
    expect(heading?.textContent).toBe(title);
    expect(heading.nextElementSibling?.textContent).toBe(byline);
    expect(Array.from(heading.nextElementSibling.querySelectorAll("bdi"), (author) => author.lang)).toEqual(["ar", "es"]);
    const button = heading.closest("button");
    expect(button.getAttribute("title")).toBe(`${title} - ${byline}`);
    expect(button.hasAttribute("aria-label")).toBe(false);
    expect(button.querySelector("[aria-hidden]")).toBeNull();
    expect(button.getAttribute("aria-haspopup")).toBe(variant === "library" ? null : "dialog");
    expect(button.getAttribute("aria-description")).toBe(variant === "library" ? "Read" : isOpds ? "About publication" : "Missing files");
    expect(card.querySelector("button[aria-label]")?.getAttribute("aria-label")).toBe(isOpds ? undefined : `Menu (${title})`);
});
