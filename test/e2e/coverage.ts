import type { ElectronApplication } from "@playwright/test";

export async function collectCoverage(app: ElectronApplication) {
    if (process.env.THORIUM_E2E_COVERAGE !== "1") return;
    await app.evaluate(async ({ webContents }) => {
        const windows = webContents.getAllWebContents().filter(wc =>
            /^filex:\/\/0\.0\.0\.0\/.*\/index_(?:library|reader)\.html(?:[?#]|$)/.test(wc.getURL()) ||
            (wc.getType() === "webview" && wc.getURL().startsWith("thoriumhttps://0.0.0.0/pdfjs/web/viewer.html")));
        if (!windows.length) throw new Error("No live Thorium windows for coverage");
        for (const wc of windows) {
            if (!await wc.executeJavaScript("globalThis.__thoriumCaptureCoverage?.()")) {
                throw new Error("E2E coverage unavailable. Build with THORIUM_E2E_COVERAGE=1.");
            }
        }
    });
}
