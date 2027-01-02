import { JSDOM } from "jsdom";

export function installLibraryDom() {
    const globals = new Map<string, PropertyDescriptor | undefined>();
    const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true, url: "http://localhost" });
    const keys = ["window", "document", "navigator", "HTMLElement", "Element", "Node", "NodeFilter", "HTMLInputElement",
        "HTMLButtonElement", "HTMLTextAreaElement", "HTMLAnchorElement", "HTMLSelectElement", "HTMLFieldSetElement", "HTMLIFrameElement",
        "SVGElement", "MutationObserver", "CustomEvent", "Event", "KeyboardEvent", "MouseEvent", "getComputedStyle",
        "requestAnimationFrame", "cancelAnimationFrame", "DocumentFragment"];
    const values = {
        ...Object.fromEntries(keys.map(key => [key, dom.window[key as keyof Window]])),
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        IS_REACT_ACT_ENVIRONMENT: true, CSS: { escape: require("css.escape") },
        ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    };
    for (const [key, value] of Object.entries(values)) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    return () => {
        dom.window.close();
        for (const [key, descriptor] of globals) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else Reflect.deleteProperty(globalThis, key);
        }
    };
}
