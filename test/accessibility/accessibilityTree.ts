import { expect, type Page } from "@playwright/test";

export async function accessibilityTree(page: Page) {
    const client = await page.context().newCDPSession(page);
    try {
        return (await client.send("Accessibility.getFullAXTree")).nodes.filter(node => !node.ignored);
    } finally {
        await client.detach();
    }
}

export async function expectRenderedIcons(page: Page) {
    const rendered = await page.evaluate(() => {
        const symbols = Array.from(document.querySelectorAll("svg symbol"), node => node.id);
        const errors: string[] = [];
        let visible = 0;
        for (const use of Array.from(document.querySelectorAll<SVGUseElement>("svg > use"))) {
            const icon = use.ownerSVGElement;
            if (!icon?.checkVisibility() || !icon.getBoundingClientRect().width) continue;
            visible++;
            const id = use.href.baseVal.slice(1);
            const { width, height } = use.getBBox();
            if (!id || symbols.filter(symbol => symbol === id).length !== 1 || !(width || height)) errors.push(id);
        }
        return { visible, errors };
    });
    expect(rendered.visible).toBeGreaterThan(0);
    expect(rendered.errors).toEqual([]);
    await expect(page.locator("svg metadata > *, svg namedview, svg sodipodi\\:namedview")).toHaveCount(0);
}
