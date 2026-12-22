import { expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import LanguageSettings from "readium-desktop/renderer/library/components/settings/LanguageSettings";

jest.mock("readium-desktop/common/services/translator", () => ({
    availableLanguages: {
        ar: "عَرَبِيّ (Arabic)",
        ca: "Catalan",
        hi: "हिन्दी (Hindī)",
        "pt-PT": "Português (Portuguese - Portugal)",
    },
}));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({ useSelector: () => "ar" }));
jest.mock("readium-desktop/renderer/common/hooks/useDispatch", () => ({ useDispatch: jest.fn() }));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({ useTranslator: () => [(key: string) => key] }));
jest.mock("readium-desktop/common/redux/actions", () => ({}));
jest.mock("readium-desktop/renderer/library/components/settings/analytics", () => ({}));
jest.mock("readium-desktop/renderer/common/components/ComboBox", () => ({
    ComboBox: ({ defaultItems, children }: {
        defaultItems: { iso: string }[];
        children: (item: { iso: string }) => React.ReactNode;
    }) => <ul>{defaultItems.map(item => <li key={item.iso} id={item.iso}>{children(item)}</li>)}</ul>,
    ComboBoxItem: ({ textValue, children }: React.PropsWithChildren<{ textValue: string }>) =>
        <span data-search={textValue}>{children}</span>,
}));

test("language options retain searchable names while isolating native names, English glosses and transliterations", () => {
    const options = JSDOM.fragment(renderToStaticMarkup(<LanguageSettings />));
    for (const option of options.querySelectorAll("[data-search]")) {
        expect(option.textContent).toBe(option.getAttribute("data-search"));
    }
    expect(options.querySelector("#ca [lang=en]").textContent).toBe("Catalan");
    expect(options.querySelector("#ar bdi[lang=ar]").textContent).toBe("عَرَبِيّ");
    expect(options.querySelector("#ar bdi[lang=en]").textContent.trim()).toBe("(Arabic)");
    expect(options.querySelector("#hi bdi[lang=hi-Latn]").textContent.trim()).toBe("(Hindī)");
    expect(options.querySelector("#pt-PT bdi[lang=pt-PT]").textContent).toBe("Português");
    expect(options.querySelector("#pt-PT bdi[lang=en]").textContent.trim()).toBe("(Portuguese - Portugal)");
});
