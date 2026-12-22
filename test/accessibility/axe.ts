import { expect, type ElectronApplication, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const axe = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

export async function scan(page: Page, app: ElectronApplication, name: string, target?: number | "dialog") {
    const guestId = typeof target === "number" ? target : undefined;
    const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
    if (!guestId) {
        tags.push("best-practice");
    }
    // Modal popovers hide the surrounding page and its landmarks from the accessibility tree.
    const context = target === "dialog" ? "document.querySelector('dialog[open], [role=dialog]')" : "document";
    const script = axe + `
        ;axe.run(${context}, { runOnly: { type: "tag", values: ${JSON.stringify(tags)} } })
            .then(r => ({
                passed: r.passes.length,
                violations: r.violations.map(v => ({
                    id: v.id, nodes: v.nodes.map(n => [n.target, n.failureSummary])
                }))
            }))
    `;
    // Each Electron guest has its own document and accessibility tree.
    const id = guestId ?? await (await app.browserWindow(page)).evaluate(win => win.webContents.id);
    const result = await app.evaluate(({ webContents }, { wc, code }) =>
        webContents.fromId(wc).executeJavaScriptInIsolatedWorld(525, [{ code }]), { wc: id, code: script });
    expect(result.passed, name).toBeGreaterThan(0);
    expect.soft(result.violations, name).toEqual([]);
}
