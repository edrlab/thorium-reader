import { afterAll, afterEach, beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import type { Root } from "react-dom/client";
import { Provider } from "react-redux";
import { combineReducers, createStore } from "redux";
import { customizationActions } from "readium-desktop/common/redux/actions";
import { customizationPackageActivatingReducer } from "readium-desktop/common/redux/reducers/customization/activate";
import { customizationPackageActivatingLockReducer } from "readium-desktop/common/redux/reducers/customization/lock";
import { customizationPackageProvisioningReducer } from "readium-desktop/common/redux/reducers/customization/provision";
import { customizationPackageUpdatesReducer } from "readium-desktop/common/redux/reducers/customization/updates";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import { setLocale, translator } from "readium-desktop/common/services/translator";
import { TranslatorContext } from "readium-desktop/renderer/common/translator.context";
import enCatalog from "readium-desktop/resources/locales/en.json";
import frCatalog from "readium-desktop/resources/locales/fr.json";

// Exercise the empty-value fallback independently of the translations submitted to Weblate.
jest.mock("readium-desktop/resources/locales/es.json", () => ({
    settings: { profiles: { update: { retry: "", lastChecked: "", nextRetry: "", unchanged: "" } } },
}));
jest.mock("readium-desktop/renderer/common/components/SVG", () => (): null => null);
jest.mock("readium-desktop/renderer/assets/styles/components/dropdown.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/popoverDialog.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/settings.scss", () => ({}));

const dom = new JSDOM("<!doctype html><body><main></main></body>", { pretendToBeVisual: true, url: "http://localhost" });
const globals = new Map<string, PropertyDescriptor | undefined>();
let Profiles: React.ComponentType;
let root: Root;

beforeAll(() => {
    const globalsToInstall: Record<string, unknown> = {
        IS_REACT_ACT_ENVIRONMENT: true, CSS: { escape: jest.requireActual("css.escape") },
        ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    };
    for (const key of [
        "window", "document", "navigator", "Node", "HTMLElement", "HTMLButtonElement", "HTMLInputElement", "HTMLSelectElement",
        "HTMLFieldSetElement", "HTMLIFrameElement", "HTMLTextAreaElement", "HTMLAnchorElement", "SVGElement", "Element",
        "Event", "MouseEvent", "KeyboardEvent", "NodeFilter", "DocumentFragment", "MutationObserver", "CustomEvent",
        "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
    ]) globalsToInstall[key] = dom.window[key as keyof Window];
    for (const [key, value] of Object.entries(globalsToInstall)) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    Profiles = jest.requireActual<typeof import("readium-desktop/renderer/library/components/settings/ProfilesSettings")>(
        "readium-desktop/renderer/library/components/settings/ProfilesSettings").default;
});

afterEach(async () => {
    await React.act(async () => root?.unmount());
    await setLocale("en");
});

afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

const local: ICustomizationProfileProvisioned = {
    id: "urn:archive", fileName: "local.thorium", title: "Archive", description: "", version: 1, revision: "a1",
    selfLinkUrl: "", presentation: { images: [], links: [], theme: undefined }, opdsPublicationView: [],
};
const remote = {
    ...local, id: "urn:press", fileName: "remote.thorium", title: "Press", revision: "b1", selfLinkUrl: "https://example.org/books",
};
const { provisioning, activating, checkUpdate, updateStatus } = customizationActions;

async function openSettings(locale: "en" | "fr" | "es", active: string) {
    await setLocale(locale);
    const store = createStore(combineReducers({
        i18n: () => ({ locale }),
        customization: combineReducers({
            activate: customizationPackageActivatingReducer, lock: customizationPackageActivatingLockReducer,
            provision: customizationPackageProvisioningReducer, updates: customizationPackageUpdatesReducer,
        }),
    }));
    store.dispatch(provisioning.build([local, remote], []));
    store.dispatch(activating.build(active));
    const dispatch = jest.spyOn(store, "dispatch");
    root = jest.requireActual<typeof import("react-dom/client")>("react-dom/client").createRoot(document.querySelector("main"));
    await React.act(async () => root.render(
        <Provider store={store}><TranslatorContext.Provider value={translator}><Profiles /></TranslatorContext.Provider></Provider>,
    ));
    const button = document.querySelector<HTMLButtonElement>("button[aria-describedby]");
    const status = document.getElementById(button.getAttribute("aria-describedby"));
    return { store, dispatch, button, status };
}

test("checks an inactive profile without selecting it and keeps focus across list and version changes", async () => {
    const { store, dispatch, button, status } = await openSettings("en", local.id);
    expect(document.querySelectorAll("button[aria-describedby]")).toHaveLength(1);
    expect(status.getAttribute("role")).toBe("status");
    expect(status.getAttribute("aria-atomic")).toBe("true");
    expect(document.getElementById(status.getAttribute("aria-labelledby")).textContent).toBe("Press");
    button.focus();
    button.click();
    expect(dispatch.mock.calls).toEqual([[checkUpdate.build(remote.id, remote.revision)]]);
    const request = { id: remote.id, revision: remote.revision, requestId: "first" };
    const invalid = { ...local, id: "urn:invalid", selfLinkUrl: "file:///local.thorium" };
    await React.act(async () => {
        store.dispatch(updateStatus.build({ ...request, status: "checking" }));
        store.dispatch(provisioning.build([invalid, local, remote], []));
    });
    expect(document.activeElement).toBe(button);
    expect(document.querySelectorAll("button[aria-describedby]")).toHaveLength(1);
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(status.textContent).toContain("Checking for updates");
    dispatch.mockClear();
    button.click();
    expect(dispatch).not.toHaveBeenCalled();

    const updated = { ...remote, version: 2, revision: "b2", title: "Press 2" };
    await React.act(async () => {
        store.dispatch(provisioning.build([local, updated], []));
        store.dispatch(updateStatus.build({ ...request, revision: updated.revision, status: "completed", outcome: "updated" }));
    });
    expect(document.activeElement).toBe(button);
    expect(status.textContent).toBe("Profile updated");
    expect(document.getElementById(status.getAttribute("aria-labelledby")).textContent).toBe("Press 2");
    expect(document.querySelector<HTMLInputElement>("input:checked").value).toBe(local.fileName);
    button.click();
    expect(dispatch).toHaveBeenLastCalledWith(checkUpdate.build(remote.id, updated.revision));
    await React.act(async () => {
        store.dispatch(provisioning.build([local, remote], []));
        store.dispatch(updateStatus.build({ ...request, revision: updated.revision, status: "completed", outcome: "updated" }));
    });
    expect(status.textContent).toBe("");
});

test.each([true, false])("preserves focus and the live region after losing the self link (focus stays on check: %s)", async (stay) => {
    const { store, button, status } = await openSettings("en", remote.id);
    const request = { id: remote.id, revision: remote.revision, requestId: "last" };
    const updated = { ...remote, version: 2, revision: "b2", selfLinkUrl: "" };
    const title = document.getElementById(status.getAttribute("aria-labelledby"));
    expect(title.closest("label").control).toBe(document.querySelector("input:checked"));
    expect(document.querySelector("[role=radiogroup] h3")).toBeNull();
    const outside = document.querySelector<HTMLInputElement>("input[type=radio]");
    button.focus();
    button.click();
    await React.act(async () => { store.dispatch(updateStatus.build({ ...request, status: "checking" })); });
    if (!stay) outside.focus();
    await React.act(async () => { store.dispatch(provisioning.build([updated, local], [])); });
    expect(button.isConnected).toBe(false);
    expect(status.isConnected).toBe(true);
    expect(document.activeElement).toBe(stay ? title : outside);
    await React.act(async () => {
        store.dispatch(updateStatus.build({ ...request, revision: updated.revision, status: "completed", outcome: "updated" }));
    });
    expect(status.textContent).toBe("Profile updated");
    expect(document.activeElement).toBe(stay ? title : outside);
    expect(document.querySelector<HTMLInputElement>("input:checked").value).toBe(remote.fileName);
});

test.each([
    ["fr", frCatalog.settings.profiles.update],
    ["es", enCatalog.settings.profiles.update],
] as const)("shows localized retry and recovery for %s and clears scheduled retry on switch", async (locale, messages) => {
    const { store, dispatch, button, status } = await openSettings(locale, remote.id);
    const request = { id: remote.id, revision: remote.revision, requestId: "first" };
    const lastChecked = Date.UTC(2026, 11, 14, 21, 33);
    const nextRetry = lastChecked + 600_000;
    await React.act(async () => {
        store.dispatch(updateStatus.build({ ...request, status: "checking" }));
        store.dispatch(updateStatus.build({ ...request, status: "completed", outcome: "timeout", lastChecked, nextRetry }));
    });
    const format = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
    const scheduled = messages.nextRetry.replace("{{- date}}", format.format(nextRetry));
    expect(button.textContent).toBe(messages.retry);
    expect(status.textContent).toContain(messages.lastChecked.replace("{{- date}}", format.format(lastChecked)));
    expect(status.textContent).toContain(scheduled);
    await React.act(async () => { store.dispatch(activating.build(local.id)); });
    expect(status.textContent).not.toContain(scheduled);
    button.click();
    expect(dispatch).toHaveBeenLastCalledWith(checkUpdate.build(remote.id, remote.revision));
    await React.act(async () => {
        store.dispatch(updateStatus.build({ ...request, requestId: "second", status: "checking" }));
        store.dispatch(updateStatus.build({ ...request, requestId: "second", status: "completed", outcome: "unchanged" }));
    });
    expect(status.textContent).toBe(messages.unchanged);
    expect(button.textContent).not.toBe(messages.retry);
});
