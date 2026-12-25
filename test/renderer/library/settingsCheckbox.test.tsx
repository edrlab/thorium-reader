import { afterAll, beforeAll, expect, jest, test } from "@jest/globals";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { SettingsCheckbox } from "readium-desktop/renderer/library/components/settings/SettingsCheckbox";

jest.mock("readium-desktop/renderer/assets/styles/components/settings.scss", () => ({}));
jest.mock("readium-desktop/renderer/common/components/SVG", () => (): null => null);

const dom = new JSDOM("<!doctype html><body><main></main></body>", { pretendToBeVisual: true });
const globals = new Map<string, PropertyDescriptor | undefined>();
beforeAll(() => {
    for (const [key, value] of Object.entries({
        window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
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

test("settings expose one native checkbox, keep focus on change and respect a policy lock", () => {
    const root = createRoot(document.querySelector("main"));
    const toggle = jest.fn();
    function Example({ locked }: { locked: boolean }) {
        const [checked, setChecked] = React.useState(false);
        return <SettingsCheckbox name="autoDelete" dir="ltr" label="Automatic deletion"
            description="Remove expired loans" checked={checked} disabled={locked}
            onChange={() => { toggle(); setChecked(!checked); }} />;
    }
    try {
        React.act(() => root.render(<Example locked={false} />));
        const input = document.querySelector("input");
        const label = document.getElementById(input.getAttribute("aria-labelledby"));
        expect(label.textContent).toBe("Automatic deletion");
        expect(label.closest("label").control).toBe(input);
        expect(document.getElementById(input.getAttribute("aria-describedby")).textContent).toBe("Remove expired loans");
        expect(document.querySelectorAll('input[type="checkbox"], [role=checkbox]')).toHaveLength(1);
        expect(input.tabIndex).toBe(0);
        input.focus();
        React.act(() => input.click());
        expect(input.checked).toBe(true);
        expect(document.activeElement).toBe(input);
        React.act(() => label.click());
        expect(input.checked).toBe(false);
        React.act(() => root.render(<Example locked />));
        expect(input.disabled).toBe(true);
        React.act(() => label.click());
        expect(toggle).toHaveBeenCalledTimes(2);
    } finally {
        React.act(() => root.unmount());
    }
});
