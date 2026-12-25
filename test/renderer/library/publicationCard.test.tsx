import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Provider } from "react-redux";
import { createStore } from "redux";
import { translator } from "readium-desktop/common/services/translator";
import type { IOpdsContributorView, IOpdsPublicationView } from "readium-desktop/common/views/opds";
import type { PublicationView } from "readium-desktop/common/views/publication";
import { TranslatorContext } from "readium-desktop/renderer/common/translator.context";
import PublicationCard from "readium-desktop/renderer/library/components/publication/PublicationCard";

jest.mock("readium-desktop/renderer/assets/styles/components/publications.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/alert.modals.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/components/Cover", () => (): null => null);
jest.mock("readium-desktop/renderer/common/components/menu/Menu", () => (): null => null);
jest.mock("readium-desktop/renderer/library/components/publication/menu/CatalogMenu", () => (): null => null);
jest.mock("readium-desktop/renderer/library/components/dialog/publicationInfos/PublicationInfo", () => ({
    PublicationInfoOpdsWithRAC: ({ children }: React.PropsWithChildren) => children,
    PublicationInfoOpdsWithRACTrigger: ({ children }: React.PropsWithChildren) => children,
    PublicationInfoOpdsWithRACContent: (): null => null,
}));

test.each(["library", "unavailable", "OPDS"])("%s cards display the complete localized title and byline", (variant) => {
    const store = createStore(() => ({ i18n: { locale: "ar" }, download: [] as never[] }));
    const title = "رحلة عبر الغابات الساحلية إلى المحيطات البعيدة في الفصول الأربعة";
    const names = [
        { en: "First author", ar: "فاطمة الزهراء عبد الرحمن" },
        { en: "Second author", ar: "Anne-Marie Fernández-García" },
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
    const byline = names.map(name => name.ar).join(", ");
    expect(heading?.textContent).toBe(title);
    expect(heading.nextElementSibling?.textContent).toBe(byline);
    const button = heading.closest("button");
    expect(button.getAttribute("title")).toBe(`${title} - ${byline}`);
    expect(button.hasAttribute("aria-label")).toBe(false);
    expect(button.querySelector("[aria-hidden]")).toBeNull();
    expect(button.getAttribute("aria-haspopup")).toBe(variant === "library" ? null : "dialog");
});
