import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import type { INoteState } from "readium-desktop/common/redux/states/renderer/note";
import type { PublicationView } from "readium-desktop/common/views/publication";

const run = jest.fn();
jest.mock("readium-desktop/renderer/reader/createStore", () => ({ getSaga: () => ({ run }) }));
jest.mock("readium-desktop/renderer/common/redux/sagas/readiumAnnotation/export", () => ({ exportAnnotationSet: jest.fn() }));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({ useSelector: () => "fr" }));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({
    useTranslator: () => [(key: string, values?: { title: string }) => values ? `${key} ${values.title}` : key],
}));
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
    run.mockReset();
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
        expect(dialog.querySelector("[role=status]").textContent).toBe("message.download.startedWithTitle Livre");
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
        const save = form.querySelector<HTMLButtonElement>("button[type=submit]");
        await React.act(async () => save.focus());
        let interrupt: () => void;
        const writing = new Promise<string>(resolve => { interrupt = () => resolve("interrupted"); });
        run.mockReturnValueOnce({ toPromise: () => writing, isRunning: () => false, isCancelled: () => false });
        await React.act(async () => form.requestSubmit());
        const status = form.querySelector("[role=status]");
        expect(status.textContent).toBe("message.download.startedWithTitle My notes");
        expect(form.querySelector("[role=alert]")).toBeNull();
        expect(form.querySelector("input").readOnly).toBe(true);
        expect(form.querySelector("select").disabled).toBe(true);
        expect(save.getAttribute("aria-busy")).toBe("true");
        expect(save.getAttribute("aria-disabled")).toBe("true");
        expect(document.activeElement).toBe(save);
        await React.act(async () => interrupt());
        expect(status.textContent).toBe("");
        expect(form.querySelector("input").readOnly).toBe(false);
        expect(form.querySelector("select").disabled).toBe(false);
        expect(save.getAttribute("aria-busy")).toBe("false");
        expect(form.isConnected).toBe(true);
        expect(form.querySelector("[role=alert]")?.textContent).toBe("message.download.errors.failed");
        expect(document.activeElement).toBe(save);
        expect(save.getAttribute("aria-disabled")).toBe("false");
        run.mockReturnValueOnce({ toPromise: () => Promise.resolve("completed"), isRunning: () => false, isCancelled: () => false });
        await React.act(async () => form.requestSubmit());
        await React.act(settleFocus);
        expect(run).toHaveBeenLastCalledWith(expect.any(Function), notes, publicationView, "My notes", "html");
        expect(document.querySelector("[role=dialog]")).toBeNull();
        expect(document.activeElement).toBe(trigger);

        await React.act(async () => trigger.click());
        run.mockReturnValueOnce({ toPromise: () => Promise.resolve("cancelled"), isRunning: () => false, isCancelled: () => false });
        await React.act(async () => document.querySelector("form").requestSubmit());
        await React.act(settleFocus);
        expect(document.querySelector("[role=dialog]")).toBeNull();
        expect(document.querySelector("[role=alert]")).toBeNull();
        expect(document.activeElement).toBe(trigger);
    } finally {
        await React.act(async () => root.unmount());
        host.remove();
    }
});

test("annotation export retries with the current filter and cancels pending work when the panel unmounts", async () => {
    run.mockReset();
    const { createRoot } = await import("react-dom/client");
    const { ExportNotesDialog } = await import("readium-desktop/renderer/reader/components/ReaderMenu/ExportNotesDialog");
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const publicationView = { publicationTitle: "" } as PublicationView;
    const notes = [{ uuid: "one" }, { uuid: "two" }] as INoteState[];
    const render = (filtered: INoteState[]) => React.act(async () => root.render(
        <ExportNotesDialog group="annotation" publicationView={publicationView} notes={filtered} popoverBoundary={host} />,
    ));
    try {
        await render(notes);
        await React.act(async () => host.querySelector("button")!.click());
        const form = document.querySelector("form")!;
        const title = form.querySelector("input")!;
        const save = form.querySelector("button[type=submit]")!;
        expect(title.value).toBe("thorium-notes_annotations");
        title.value = "  Filtered  ";
        form.querySelector("select")!.value = "html";
        run.mockImplementationOnce(() => { throw new Error("export unavailable"); });
        await React.act(async () => form.requestSubmit());
        expect(run).toHaveBeenLastCalledWith(expect.any(Function), notes, publicationView, "Filtered", "html");
        const firstAlert = form.querySelector("[role=alert]");
        expect(firstAlert?.textContent).toBe("message.download.errors.failed");
        expect(save.getAttribute("aria-disabled")).toBe("false");
        run.mockImplementationOnce(() => { throw new Error("still unavailable"); });
        await React.act(async () => form.requestSubmit());
        expect(firstAlert.isConnected).toBe(false);
        expect(form.querySelector("[role=alert]")?.textContent).toBe("message.download.errors.failed");

        await render([]);
        expect(save.getAttribute("aria-disabled")).toBe("true");
        await React.act(async () => form.requestSubmit());
        expect(run).toHaveBeenCalledTimes(2);
        await render([notes[1]]);
        const cancel = jest.fn();
        run.mockReturnValueOnce({ toPromise: () => new Promise<void>(() => {}), isRunning: () => true, cancel });
        await React.act(async () => form.requestSubmit());
        expect(run).toHaveBeenLastCalledWith(expect.any(Function), [notes[1]], publicationView, "Filtered", "html");
        expect(form.querySelector("[role=alert]")).toBeNull();
        expect(save.getAttribute("aria-disabled")).toBe("true");
        await React.act(async () => root.render(<></>));
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(document.querySelector("[role=dialog]")).toBeNull();
    } finally {
        await React.act(async () => root.unmount());
        host.remove();
    }
});
