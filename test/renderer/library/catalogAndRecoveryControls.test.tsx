import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import type { Root } from "react-dom/client";
import { opdsFeedColors } from "readium-desktop/common/models/opds";
import { OpdsFeedColorPicker } from "readium-desktop/renderer/library/components/dialog/OpdsFeedColorPicker";
import SettingsRecovery from "readium-desktop/renderer/library/components/settings/SettingsRecovery";

jest.mock("readium-desktop/renderer/assets/styles/components/catalogs.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/buttons.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/settings.scss", () => ({}));
jest.mock("readium-desktop/renderer/assets/styles/components/alert.modals.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/components/SVG", () => () => <svg />);
jest.mock("readium-desktop/renderer/common/components/AlertDialog", () => ({
    Root: ({ isOpen, children }: React.PropsWithChildren<{ isOpen: boolean }>) => isOpen ? <div role="alertdialog">{children}</div> : null,
    Portal: "div", Content: "div", Title: "h2", Description: "p",
    Cancel: ({ children }: React.PropsWithChildren) => children,
    Action: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock("readium-desktop/renderer/common/hooks/useSelector", () => ({ useSelector: () => "en" }));
jest.mock("readium-desktop/renderer/common/hooks/useTranslator", () => ({
    useTranslator: () => [(key: string, values?: { count: number }) => values ? `${key} ${values.count}` : key],
}));
const mockFind = jest.fn();
const mockRecover = jest.fn();
let mockResponse: { time: number; result?: readonly { identifier: string }[]; error?: boolean };
let mockRecoverResponse: { time: number };
jest.mock("readium-desktop/renderer/common/hooks/useApi", () => ({
    useApi: (_id: string, method: string) => method === "publication/findAllRecoverable" ?
        [{ data: mockResponse }, mockFind] : [{ data: mockRecoverResponse }, mockRecover],
}));

const dom = new JSDOM("<!doctype html><main></main>");
const globals = new Map<string, PropertyDescriptor | undefined>();
let root: Root;

beforeAll(() => {
    for (const [key, value] of Object.entries({
        window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
    })) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
});
beforeEach(() => {
    mockFind.mockClear();
    mockRecover.mockClear();
    mockResponse = undefined;
    mockRecoverResponse = undefined;
    root = jest.requireActual<typeof import("react-dom/client")>("react-dom/client").createRoot(document.querySelector("main"));
});
afterEach(async () => { await React.act(async () => root.unmount()); });
afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

test("keeps the recovery status mounted through empty, nonempty and failed checks without moving focus", async () => {
    const render = () => React.act(async () => root.render(<SettingsRecovery defaultDirectory="library" userDirectory="" />));
    await render();
    const status = document.querySelector('[role="status"]');
    const check = document.querySelector("button");
    const reveal = jest.fn();
    check.scrollIntoView = reveal;
    check.focus();
    for (const [response, expected] of [
        [{ time: 1, result: [] }, "settings.storage.recovery.none"],
        [{ time: 2, result: [{ identifier: "a" }, { identifier: "b" }] }, "settings.storage.recovery.recoverableCount 2"],
        [{ time: 3, error: true }, "message.storage.recovery.failure"],
    ] as const) {
        await React.act(async () => check.click());
        expect(status.textContent).toBe("settings.storage.recovery.checking");
        reveal.mockClear();
        mockResponse = response;
        await render();
        expect(document.querySelector('[role="status"]')).toBe(status);
        expect(status.textContent).toContain(expected);
        expect(document.activeElement).toBe(check);
        expect(reveal).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
        reveal.mockClear();
        window.dispatchEvent(new window.Event("resize"));
        expect(reveal).toHaveBeenCalledTimes(1);
    }

    await React.act(async () => check.click());
    check.blur();
    reveal.mockClear();
    mockResponse = { time: 4, result: [] };
    await render();
    window.dispatchEvent(new window.Event("resize"));
    expect(reveal).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(check);
});

test("confirming recovery announces progress and preserves focus through the automatic recheck", async () => {
    const render = () => React.act(async () => root.render(<SettingsRecovery defaultDirectory="library" userDirectory="" />));
    await render();
    const status = document.querySelector('[role="status"]');
    const check = document.querySelector("button");
    check.scrollIntoView = jest.fn();
    await React.act(async () => check.click());
    mockResponse = { time: 1, result: [{ identifier: "a" }, { identifier: "b" }] };
    await render();
    const recover = document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    recover.focus();
    await React.act(async () => recover.click());
    const yes = document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')[1];
    yes.focus();
    await React.act(async () => yes.click());
    expect(mockRecover).toHaveBeenCalledWith(["a", "b"]);
    expect(status.textContent).toBe("settings.storage.recovery.actions.recovering");
    expect(document.activeElement).toBe(check);
    expect(check.getAttribute("aria-disabled")).toBe("true");
    await React.act(async () => check.click());
    expect(mockFind).toHaveBeenCalledTimes(1);
    mockRecoverResponse = { time: 2 };
    await render();
    expect(mockFind).toHaveBeenCalledTimes(2);
    expect(status.textContent).toBe("settings.storage.recovery.checking");
    mockResponse = { time: 3, result: [] };
    await render();
    expect(status.textContent).toBe("settings.storage.recovery.none");
    expect(recover.isConnected).toBe(false);
    expect(check.getAttribute("aria-disabled")).toBe("false");
    expect(document.activeElement).toBe(check);
});

test("exposes visible color names and keeps the selected indicator local to each catalog", async () => {
    const changeColor = jest.fn();
    await React.act(async () => root.render(<>
        <OpdsFeedColorPicker value="blue" onChange={changeColor} />
        <OpdsFeedColorPicker value="orange" onChange={jest.fn()} />
    </>));
    const [first, second] = document.querySelectorAll("fieldset");
    expect(first.querySelector("legend").textContent).toBe("opds.color.title");
    const radios = Array.from(first.querySelectorAll("input"));
    expect(radios.map(radio => radio.labels[0].textContent)).toEqual(opdsFeedColors.map(color => `opds.color.${color}`));
    expect(first.querySelector("input:checked + label svg")).toBeTruthy();
    expect(first.querySelectorAll("label svg")).toHaveLength(1);
    await React.act(async () => first.querySelector<HTMLInputElement>('input[value="orange"]').labels[0].click());
    expect(changeColor).toHaveBeenCalledWith("orange");
    expect(second.querySelector<HTMLInputElement>("input:checked").value).toBe("orange");
});
