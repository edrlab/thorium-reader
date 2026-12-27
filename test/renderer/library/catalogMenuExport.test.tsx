import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { ToastType } from "readium-desktop/common/models/toast";
import { setLocale, translate } from "readium-desktop/common/services/translator";
import type { PublicationView } from "readium-desktop/common/views/publication";

const mockDispatch = jest.fn();
const mockResult = jest.fn<() => Promise<string>>();
const mockRun = jest.fn((..._args: unknown[]) => ({ toPromise: mockResult }));
const mockTranslate = translate;
jest.mock("readium-desktop/renderer/assets/styles/components/dropdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/components/SVG", () => (): null => null);
jest.mock("readium-desktop/renderer/common/components/ImportAnnotationsDialog", () => ({ ImportAnnotationsDialog: (): null => null }));
jest.mock("readium-desktop/renderer/common/hooks/useDispatch", () => ({ useDispatch: () => mockDispatch }));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({ useSelector: () => "en" }));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({ useTranslator: () => [mockTranslate] }));
jest.mock("readium-desktop/renderer/common/redux/api/api", () => ({}));
jest.mock("readium-desktop/renderer/common/redux/sagas/readiumAnnotation/export", () => ({ exportAnnotationSet: jest.fn() }));
jest.mock("readium-desktop/renderer/library/createStore", () => ({ getSaga: () => ({ run: mockRun }) }));
jest.mock("readium-desktop/renderer/library/components/publication/menu/PublicationExportButton", () => (): null => null);
jest.mock("readium-desktop/renderer/library/components/dialog/DeletePublicationConfirm", () => (): null => null);
jest.mock("readium-desktop/renderer/library/components/dialog/publicationInfos/PublicationInfo", () => ({
    PublicationInfoLibWithRAC: (): null => null,
    PublicationInfoLibWithRACTrigger: (): null => null,
    PublicationInfoLibWithRACContent: (): null => null,
}));
jest.mock("readium-desktop/common/redux/actions", () => ({
    toastActions: { openRequest: jest.requireActual("readium-desktop/common/redux/actions/toast/openRequest") },
}));

const dom = new JSDOM("<!doctype html><body><main></main></body>", { pretendToBeVisual: true });
const globals = new Map<string, PropertyDescriptor | undefined>();
beforeAll(async () => {
    await setLocale("en");
    for (const [key, value] of Object.entries({
        window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
        HTMLElement: dom.window.HTMLElement, HTMLIFrameElement: dom.window.HTMLIFrameElement,
    })) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
});
afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

test.each([true, false])("library note export reports failures once and allows a silent retry (openable %s)", async isOpenable => {
    const CatalogMenu = jest.requireActual<typeof import("readium-desktop/renderer/library/components/publication/menu/CatalogMenu")>(
        "readium-desktop/renderer/library/components/publication/menu/CatalogMenu").default;
    const { createRoot } = await import("react-dom/client");
    const root = createRoot(document.querySelector("main"));
    const book = { identifier: "id", publicationTitle: "Book", isOpenable } as PublicationView;
    const notes = [{ uuid: "annotation" }];
    const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(notes));
    mockDispatch.mockClear();
    mockRun.mockClear();
    try {
        await React.act(async () => root.render(<CatalogMenu publicationView={book} />));
        const button = document.querySelector<HTMLButtonElement>("main button");
        expect(button.textContent).toBe("Export notes");
        button.focus();
        fetch.mockResolvedValueOnce(Response.json(notes, { status: 500 }))
            .mockResolvedValueOnce(new Response("malformed"))
            .mockResolvedValueOnce(Response.json(false))
            .mockResolvedValueOnce(Response.json([]))
            .mockRejectedValueOnce(new Error("network"));
        mockResult.mockRejectedValueOnce(new Error("conversion")).mockResolvedValueOnce("interrupted");
        for (let attempt = 1; attempt <= 7; attempt++) {
            await React.act(async () => button.click());
            expect(mockDispatch).toHaveBeenCalledTimes(attempt);
            expect(mockDispatch).toHaveBeenLastCalledWith({
                type: "TOAST_OPEN_REQUEST",
                payload: { type: ToastType.Error, data: "Export notes — Download failed.", publicationIdentifier: undefined },
            });
            expect(button.getAttribute("aria-disabled")).toBe("false");
            expect(document.activeElement).toBe(button);
        }
        expect(mockRun).toHaveBeenCalledTimes(2);
        expect(mockRun).toHaveBeenLastCalledWith(expect.any(Function), notes, book, "Book", "annotation");
        mockDispatch.mockClear();
        let cancel: () => void;
        mockResult.mockImplementationOnce(() => new Promise(resolve => { cancel = () => resolve("cancelled"); }))
            .mockResolvedValueOnce("completed");
        await React.act(async () => button.click());
        expect(button.getAttribute("aria-disabled")).toBe("true");
        await React.act(async () => button.click());
        expect(mockRun).toHaveBeenCalledTimes(3);
        await React.act(async () => cancel());
        expect(button.getAttribute("aria-disabled")).toBe("false");
        await React.act(async () => button.click());
        expect(mockRun).toHaveBeenCalledTimes(4);
        expect(mockDispatch).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(button);
    } finally {
        fetch.mockRestore();
        await React.act(async () => root.unmount());
    }
});
