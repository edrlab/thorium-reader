import { expect, type Page } from "@playwright/test";
import { openPreface, test } from "./fixtures";

async function checkPublicationInfo(page: Page) {
    const details = page.getByRole("dialog", { name: "About publication", exact: true });
    const title = details.getByRole("heading", { name: "About publication", exact: true, includeHidden: true });
    await expect(title).toHaveCount(1);
    await expect(title).toBeInViewport();
    await expect(details).toHaveAttribute("aria-labelledby", await title.getAttribute("id"));
    await expect(details.getByRole("heading", { name: "About publication", level: 1 })).toBeVisible();
    await expect(details.getByRole("heading", { name: "Accessible EPUB 3", level: 2 })).toBeVisible();
    for (const name of ["Publication Details", "Accessibility", "Tags", "Progression"]) {
        await expect(details.getByRole("heading", { name, level: 3 })).toBeVisible();
    }
    await expect(details.getByRole("heading", { name: "Ways of reading", level: 4 })).toBeVisible();
    await expect(details.locator("h5, h6, :is(h1,h2,h3,h4)[tabindex='0']")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(details).toBeHidden();
}

test("About publication uses its visible title and keeps Where am I focus separate from the tab order", async ({ app, library, reader }) => {
    await openPreface(reader, app);
    await reader.keyboard.press("Control+t");
    const toolbar = reader.getByRole("navigation", { name: "toolbar" });
    await expect(toolbar).toBeFocused();
    await expect(toolbar).toHaveCSS("outline-style", "solid");
    await expect(reader.getByRole("heading", { name: /^(toolbar|main content)$/i })).toHaveCount(0);
    await reader.keyboard.press("Tab");
    await expect(reader.getByRole("button", { name: /Close this reading window/ })).toBeFocused();
    const info = reader.getByRole("button", { name: "Information", exact: true });
    await info.press("Enter");
    await checkPublicationInfo(reader);
    await expect(info).toBeFocused();
    await reader.keyboard.press("Control+Shift+i");
    const progress = reader.getByRole("heading", { name: "Progression", level: 3 });
    await expect(progress).toBeFocused();
    await expect(progress).toHaveAttribute("tabindex", "-1");
    await reader.keyboard.press("Escape");
    await expect(progress).toBeHidden();

    await reader.getByRole("button", { name: /Close this reading window/ }).click();
    await library.bringToFront();
    await library.getByRole("button", { name: "All publications", exact: true }).press("Enter");
    await library.getByRole("button", { name: /Menu.*Accessible EPUB 3/ }).first().press("Enter");
    const about = library.getByRole("button", { name: "About publication", exact: true });
    await about.press("Enter");
    await checkPublicationInfo(library);
    await expect(about).toBeFocused();
});
