import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { convertHttpUrlToCustomScheme } from "@r2-navigator-js/electron/common/sessions";
import { JSDOM } from "jsdom";
import { createOrGetPdfEventBus, pdfMount } from "readium-desktop/renderer/reader/pdf/driver";

jest.mock("electron", () => ({ ipcRenderer: { send: jest.fn() } }));
jest.mock("readium-desktop/renderer/reader/createStore", () => ({
    getStore: () => ({ getState: () => ({ reader: { pdfConfig: mockPdfConfig } }) }),
}));

let dom: JSDOM;
let mockPdfConfig: { scale?: string; spreadmode?: number };
const pdfUrl = "thoriumhttps://0.0.0.0/pub/Ab%2Fc%3D/my%20book.pdf?part=1&lang=fr";
const position = { page: "12", zoom: "page-width", scrollTop: 312 };

beforeEach(() => {
    mockPdfConfig = {};
    dom = new JSDOM('<div id="publication_viewport"></div>', { url: "filex://0.0.0.0/dist/index_reader.html" });
    Object.assign(globalThis, { window: dom.window, document: dom.window.document });
    jest.spyOn(console, "log").mockImplementation(() => undefined);
});

afterEach(() => {
    dom.window.close();
    for (const key of ["window", "document"]) Reflect.deleteProperty(globalThis, key);
    jest.restoreAllMocks();
});

function mount(path: string) {
    const viewport = document.getElementById("publication_viewport") as HTMLDivElement;
    pdfMount(path, viewport, position);
    const view = Object.assign(viewport.querySelector("webview"), {
        send: jest.fn(), clearHistory: jest.fn(), getWebContentsId: () => 17,
    });
    const receive = (key: string, payload?: unknown, channel = "pdf-eventbus") =>
        view.dispatchEvent(Object.assign(new window.Event("ipc-message"), {
            channel, args: [{ key: JSON.stringify(key), payload }],
        }));
    return { view, receive };
}

test("a subscription made before mount receives updates after PDF.js starts with the restored position", () => {
    const bus = createOrGetPdfEventBus();
    const changed = jest.fn();
    bus.subscribe("pageNumber", changed);
    const { view, receive } = mount(convertHttpUrlToCustomScheme(pdfUrl));
    const url = new URL(view.getAttribute("src"));
    // The viewer reads everything following &thoriumpdfdata= as one encoded value.
    expect([...url.searchParams.keys()]).toEqual(["file", "thoriumpdfdata"]);
    expect(url.searchParams.get("file")).toBe(pdfUrl);
    const saved = Buffer.from(url.searchParams.get("thoriumpdfdata"), "base64");
    expect(JSON.parse(saved.toString("utf8"))).toEqual(position);

    view.dispatchEvent(new window.Event("dom-ready"));
    expect(view.clearHistory).toHaveBeenCalledTimes(1);
    expect(view.send).not.toHaveBeenCalled();
    mockPdfConfig = { scale: "page-width", spreadmode: 2 };
    view.dispatchEvent(new window.Event("did-finish-load"));
    expect(view.send).toHaveBeenCalledWith("pdf-eventbus", {
        key: '"start"', payload: JSON.stringify([pdfUrl, "page-width", 2]),
    });
    receive("pageNumber", "[12]");
    expect(changed.mock.calls).toEqual([[12]]);
});

test("malformed and unrelated IPC cannot interrupt valid messages or other PDF listeners", () => {
    const { view, receive } = mount(pdfUrl);
    view.dispatchEvent(new window.Event("did-finish-load"));
    expect(view.send).toHaveBeenCalledWith("pdf-eventbus", {
        key: '"start"', payload: JSON.stringify([pdfUrl, "page-fit", 0]),
    });
    const bus = createOrGetPdfEventBus();
    const changed = jest.fn();
    const ready = jest.fn();
    bus.subscribe("ready", ready);
    bus.subscribe("pageNumber", () => { throw new Error("stale listener"); });
    bus.subscribe("pageNumber", changed);
    bus.subscribe("pageNumber", changed);
    receive("pageNumber", "[2]", "other");
    receive("pageNumber", "{");
    receive("pageNumber", "{}");
    receive("ready");
    receive("pageNumber", [3]);
    receive("pageNumber", "[4]");
    expect(ready.mock.calls).toEqual([[]]);
    expect(changed.mock.calls).toEqual([[3], [4]]);
});

test("unsubscribing one PDF control preserves callbacks for other events and controls", () => {
    const { receive } = mount(pdfUrl);
    const bus = createOrGetPdfEventBus();
    const control = jest.fn();
    const toolbar = jest.fn();
    bus.subscribe("pageNumber", control);
    bus.subscribe("numberofpages", control);
    bus.subscribe("pageNumber", toolbar);
    bus.remove(control, "pageNumber");
    receive("pageNumber", [2]);
    receive("numberofpages", [20]);
    bus.remove(control);
    bus.removeKey("pageNumber");
    receive("numberofpages", [25]);
    receive("pageNumber", [3]);
    expect(control.mock.calls).toEqual([[20]]);
    expect(toolbar.mock.calls).toEqual([[2]]);
});
