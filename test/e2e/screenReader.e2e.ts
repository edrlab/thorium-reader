import { expect } from "@playwright/test";
import { test } from "./fixtures";

for (const choice of ["Yes", "No"]) {
    test(`remember the ${choice} answer to screen reader detection when the library restarts`, async ({ desktop }) => {
        const { library } = desktop;
        const detect = async () => {
            await desktop.enableScreenReader();
            const win = await desktop.app.browserWindow(desktop.library);
            await win.evaluate(window => window.webContents.send("accessibility-support-changed-raw", true));
        };
        await detect();
        const invite = library.getByRole("alert").filter({ hasText: "Optimize for screen reader" });
        await invite.getByRole("link", { name: choice, exact: true }).press("Enter");
        await expect(library.getByRole("alert").filter({ hasText: `Optimize for screen reader (${choice})` })).toBeVisible();
        await desktop.restart();
        await detect();
        await desktop.library.getByRole("button", { name: "Application Settings" }).click();
        const setting = desktop.library.getByRole("checkbox", { name: "Enhance screen reader experience" });
        await expect(setting).toBeChecked({ checked: choice === "Yes" });
        await desktop.library.keyboard.press("Escape");
        await expect(desktop.library.getByRole("alert").getByRole("link", { name: "Yes" })).toHaveCount(0);
    });
}
