import { expect, type Locator } from "@playwright/test";

// For solid UI surfaces only. Accumulate translucent backgrounds in paint order.
export async function expectContrast(element: Locator, property: "color" | "outlineColor" = "color") {
    const result = await element.evaluate(async (node, foreground) => {
        const layers: Element[] = [];
        for (let el = node; el; el = el.parentElement) {
            layers.unshift(el);
        }
        await Promise.allSettled(layers.flatMap(el => el.getAnimations()
            .filter(animation => animation instanceof CSSTransition).map(animation => animation.finished)));
        const context = document.createElement("canvas").getContext("2d");
        const paint = (color: string) => {
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
        };
        const luminance = () => {
            const [r, g, b, alpha] = Array.from(context.getImageData(0, 0, 1, 1).data);
            if (alpha !== 255) throw new Error("Missing opaque background");
            const linear = [r, g, b].map(channel => channel / 255)
                .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
            return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
        };
        for (const layer of layers) {
            const style = getComputedStyle(layer);
            if (Number(style.opacity) < 1) {
                throw new Error(`Cannot measure contrast through ${layer.tagName} with opacity ${style.opacity}`);
            }
            if (foreground === "outlineColor" && layer === node) continue;
            paint(style.backgroundColor);
        }
        const bg = luminance();
        const color = getComputedStyle(node)[foreground];
        paint(color);
        const fg = luminance();
        return { color, ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) };
    }, property);
    expect(result.ratio, `${element} ${property} ${result.color}`).toBeGreaterThanOrEqual(property === "color" ? 4.5 : 3);
}
