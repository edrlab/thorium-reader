import { _electron, expect, test as base, type ElectronApplication, type Page, type TestInfo } from "@playwright/test";
import * as path from "node:path";
import { thoriumWindow } from "../accessibility/fixtures";
import { collectCoverage } from "./coverage";

const root = path.resolve(__dirname, "../..");

class Desktop {
    public app: ElectronApplication;
    public library: Page;
    private launches = 0;

    public constructor(private readonly info: TestInfo) {}

    public async launch() {
        this.app = await _electron.launch({
            cwd: root,
            args: [
                path.join(root, "test/customization/e2e/electron.cjs"),
                "--user-data-dir=" + this.info.outputPath("profile"),
                "--lang=en-US",
            ],
        });
        this.launches++;
        this.app.context().setDefaultTimeout(15_000);
        await this.app.context().tracing.start({ screenshots: true, snapshots: true });
        this.library = await thoriumWindow(this.app, "library");
        await expect(this.library.getByRole("button", { name: "Application Settings" })).toBeVisible();
    }

    public async importBook(file: string) {
        // Only replace the native file chooser. Thorium handles the actual import.
        await this.app.evaluate(({ dialog }, selected) => {
            const original = dialog.showOpenDialog;
            dialog.showOpenDialog = async () => {
                dialog.showOpenDialog = original;
                return { canceled: false, filePaths: [selected] };
            };
        }, file);
        await this.library.getByRole("main").getByRole("button", { name: "Import publication" }).click();
    }

    public async openBook(title: string) {
        await this.library.getByRole("main").getByText(title, { exact: true }).first().click();
        return thoriumWindow(this.app, "reader");
    }

    public async resize(page: Page, width: number, height: number) {
        // Thorium sets or removes the native menu after load, changing the content height.
        await page.waitForLoadState("load");
        await expect(page.locator("webview").first()).toBeVisible();
        const win = await this.app.browserWindow(page);
        await win.evaluate((window, size) => {
            if (window.isMaximized()) window.unmaximize();
            window.setContentSize(size.width, size.height);
        }, { width, height });
        await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
    }

    public async closeReader(reader: Page) {
        await collectCoverage(this.app);
        await reader.getByRole("button", { name: /Close this reading window/ }).click();
        await expect.poll(() => reader.isClosed()).toBe(true);
        await this.library.bringToFront();
    }

    public async restart() {
        await this.shutdown();
        await this.launch();
    }

    public async shutdown() {
        if (!this.app) return;
        try {
            if (this.info.status !== this.info.expectedStatus) {
                for (const [i, page] of this.app.windows().entries()) {
                    await page.screenshot({ path: this.info.outputPath("window-" + i + ".png"), timeout: 3000 })
                        .catch((): void => { /* Window closed while capturing the failure. */ });
                }
            }
            await this.app.context().tracing.stop({ path: this.info.outputPath("trace-" + this.launches + ".zip") });
            await collectCoverage(this.app);
        } finally {
            await this.app.close();
            this.app = undefined;
        }
    }
}

export const test = base.extend<{ desktop: Desktop }>({
    desktop: async ({}, use, info) => {
        const desktop = new Desktop(info);
        try {
            await desktop.launch();
            await use(desktop);
        } finally {
            await desktop.shutdown();
        }
    },
});
