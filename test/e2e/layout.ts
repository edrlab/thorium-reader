import { expect, type Locator } from "@playwright/test";

// Playwright reports content-window CSS pixels, independent of desktop scaling and window decorations.
export async function box(locator: Locator) {
    const rect = await locator.boundingBox({ timeout: 1500 });
    if (!rect) throw new Error(`No visible box for ${locator}`);
    const { x, y, width, height } = rect;
    return { ...rect, right: x + width, bottom: y + height, centerX: x + width / 2, centerY: y + height / 2 };
}

export function expectPx(label: string, actual: number, expected: number, tolerance = 1) {
    expect(Math.abs(actual - expected), `${label} expected ${expected} ± ${tolerance} CSS px, got ${actual}`)
        .toBeLessThanOrEqual(tolerance);
}

type Rect = { x: number; y: number; width: number; height: number };

export function expectBox(label: string, actual: Rect, expected: Rect) {
    for (const key of ["x", "y", "width", "height"] as const) {
        expectPx(`${label} ${key}`, actual[key], expected[key]);
    }
}
