import type { ElectronApplication } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export async function closeTestApp(app: ElectronApplication, profile: string) {
    try {
        await app.close();
    } finally {
        const error = join(profile, "main-process-error.txt");
        if (existsSync(error)) {
            throw new Error("Uncaught Electron main process error\n" + readFileSync(error, "utf8"));
        }
    }
}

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
