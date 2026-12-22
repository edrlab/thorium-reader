import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import type { INoteState } from "readium-desktop/common/redux/states/renderer/note";
import type { PublicationView } from "readium-desktop/common/views/publication";

const run = jest.fn();
jest.mock("readium-desktop/renderer/reader/createStore", () => ({ getSaga: () => ({ run }) }));
jest.mock("readium-desktop/renderer/common/redux/sagas/readiumAnnotation/export", () => ({ exportAnnotationSet: jest.fn() }));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({ useSelector: () => "fr" }));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({ useTranslator: () => [(key: string) => key] }));
jest.mock("readium-desktop/renderer/assets/styles/components/annotations.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/bookmarks.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/dropdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/inputs.scss", () => ({}));

const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "http://localhost" });
const globals = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
    const keys = [
        "window", "document", "navigator", "HTMLElement", "Element", "Node", "NodeFilter", "HTMLInputElement",
        "HTMLButtonElement", "HTMLTextAreaElement", "HTMLAnchorElement", "HTMLSelectElement", "HTMLFieldSetElement",
        "HTMLIFrameElement", "DocumentFragment", "SVGElement", "MutationObserver", "CustomEvent", "Event", "FormData",
        "KeyboardEvent", "MouseEvent", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
    ];
    const bindings = {
        ...Object.fromEntries(keys.map(key => [key, dom.window[key as keyof Window]])),
        IS_REACT_ACT_ENVIRONMENT: true,
        CSS: { escape: jest.requireActual("css.escape") },
        ResizeObserver: class {
            observe() {}
            unobserve() {}
            disconnect() {}
        },
    };
    for (const [key, value] of Object.entries(bindings)) {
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

test("export prevents duplicate requests, cancels in-progress work and preserves the form for retry", async () => {
    const { createRoot } = await import("react-dom/client");
    const { ExportNotesDialog } = await import("readium-desktop/renderer/reader/components/ReaderMenu/ExportNotesDialog");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const notes = [{ uuid: "filtered-bookmark" }] as INoteState[];
    const publicationView = { publicationTitle: { en: "Book", fr: "Livre" } } as unknown as PublicationView;
    const settleFocus = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    try {
        await React.act(async () => root.render(<>
            <ExportNotesDialog group="annotation" publicationView={publicationView} notes={[]} popoverBoundary={host} />
            <ExportNotesDialog group="bookmark" publicationView={publicationView} notes={notes} popoverBoundary={host} />
        </>));
        const [disabled, trigger] = Array.from(host.querySelectorAll("button"));
        expect(disabled.disabled).toBe(true);
        expect(trigger.getAttribute("aria-label")).toContain("reader.marks.bookmarks");
        expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
        await React.act(async () => trigger.focus());
        await React.act(async () => trigger.click());
        await React.act(settleFocus);
        const dialog = document.querySelector("[role=dialog]")!;
        expect(dialog.getAttribute("aria-label")).toBe(trigger.getAttribute("aria-label"));
        const title = dialog.querySelector("input")!;
        const format = dialog.querySelector("select")!;
        expect(document.activeElement).toBe(title);
        expect(title.labels[0].textContent).toBe("reader.annotations.annotationsExport.title");
        expect(format.labels[0].textContent).toBe("catalog.format");
        expect(title.value).toBe("Livre");
        title.value = "   ";
        const cancel = jest.fn();
        let finish: () => void;
        const pending = new Promise<void>(resolve => { finish = resolve; });
        run.mockReturnValueOnce({ toPromise: () => pending, isRunning: () => true, isCancelled: () => true, cancel });
        await React.act(async () => title.form.requestSubmit());
        await React.act(async () => title.form.requestSubmit());
        expect(run).toHaveBeenCalledTimes(1);
        expect(run).toHaveBeenCalledWith(expect.any(Function), notes, publicationView, "Livre", "annotation");
        await React.act(async () => dialog.querySelector<HTMLButtonElement>("form button[type=button]")!.click());
        await React.act(settleFocus);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(trigger);

        await React.act(async () => trigger.click());
        await React.act(async () => finish());
        const form = document.querySelector("form")!;
        form.querySelector("input")!.value = "My notes";
        form.querySelector("select")!.value = "html";
        run.mockReturnValueOnce({ toPromise: () => Promise.reject(new Error("conversion")), isRunning: () => false });
        await React.act(async () => form.requestSubmit());
        expect(form.querySelector("[role=alert]")?.textContent).toBe("message.download.errors.failed");
        run.mockReturnValueOnce({ toPromise: () => Promise.resolve(), isRunning: () => false, isCancelled: () => false });
        await React.act(async () => form.requestSubmit());
        await React.act(settleFocus);
        expect(run).toHaveBeenLastCalledWith(expect.any(Function), notes, publicationView, "My notes", "html");
        expect(document.querySelector("[role=dialog]")).toBeNull();
        expect(document.activeElement).toBe(trigger);
    } finally {
        await React.act(async () => root.unmount());
        host.remove();
    }
});
