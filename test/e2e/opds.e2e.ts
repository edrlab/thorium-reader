import { expect } from "@playwright/test";
import type { Server } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { openPreface } from "../accessibility/fixtures";
import { expectPositionAnnouncement, test as base } from "./fixtures";

const test = base.extend<{ privateCatalog: { origin: string; credentials: string } }>({
    privateCatalog: async ({ desktop }, use) => {
        const moduleUrl = pathToFileURL(resolve(__dirname, "../../projects/opds-progression/server.mjs"));
        const { startOpdsProgressionServer, closeOpdsProgressionServer } = await import(moduleUrl.href);
        const basicAuth = { username: "reader", password: "local-only" };
        const server: Server = await startOpdsProgressionServer(0, { basicAuth, log: () => {} });
        try {
            const address = server.address();
            if (!address || typeof address === "string") throw new Error("Missing OPDS fixture port");
            const origin = `http://127.0.0.1:${address.port}`;
            const { library } = desktop;
            const dialog = library.getByRole("dialog");
            await library.getByRole("button", { name: "Catalogs", exact: true }).click();
            await library.getByRole("button", { name: "Add OPDS feed" }).click();
            await dialog.getByLabel("Name:").fill("Private books");
            await dialog.getByLabel("Link:").fill(origin + "/opds/v2/catalog.json");
            await dialog.getByRole("button", { name: "Add", exact: true }).click();
            await library.getByRole("link", { name: "Private books" }).click();

            const login = library.getByRole("textbox", { name: "Login" });
            const password = library.getByLabel("Password", { exact: true });
            const submit = library.getByRole("button", { name: "Login", exact: true });
            await login.fill(basicAuth.username);
            await password.fill("wrong");
            await submit.click();
            await expect(library.locator("form").getByRole("alert")).toContainText("Unable to sign in");
            await expect(password).toHaveValue("");
            const book = library.getByRole("button", { name: /Accessible EPUB 3/ });
            await expect(book).toHaveCount(0);
            await login.fill(basicAuth.username);
            await password.fill(basicAuth.password);
            await submit.click();

            await book.click();
            await dialog.getByRole("button", { name: /Import.*EPUB/ }).click();
            await expect(dialog.getByRole("button", { name: "Read", exact: true })).toBeVisible();
            await dialog.getByRole("button", { name: "Close", exact: true }).click();
            await expect(dialog).toBeHidden();
            await library.getByRole("button", { name: "All publications", exact: true }).click();
            const credentials = Buffer.from(`${basicAuth.username}:${basicAuth.password}`).toString("base64");
            await use({ origin, credentials });
        } finally {
            await closeOpdsProgressionServer(server);
        }
    },
});

test("retry OPDS login, import a protected EPUB and sync the new reading position", { tag: "@smoke" }, async ({ desktop, privateCatalog }) => {
    const reader = await desktop.openBook("Accessible EPUB 3");
    const resume = reader.getByRole("alertdialog", { name: "Resume from another device?" });
    await expect(resume).toContainText("62.5%");
    await resume.getByRole("button", { name: "Cancel" }).click();
    await openPreface(reader, desktop.app);
    const { origin, credentials } = privateCatalog;
    await expect(async () => {
        const response = await fetch(origin + "/__test/state", { headers: { Authorization: "Basic " + credentials } });
        const state = await response.json() as { progression: number; requests: { lastPutStatus?: number } };
        expect(state.requests.lastPutStatus).toBe(200);
        expect(state.progression).toBeGreaterThan(0);
        expect(state.progression).toBeLessThan(0.1);
    }).toPass({ timeout: 15_000 });
});

test("resume from another device maps to the correct EPUB chapter and updates the catalog", async ({ desktop, privateCatalog }) => {
    const reader = await desktop.openBook("Accessible EPUB 3");
    const resume = reader.getByRole("alertdialog", { name: "Resume from another device?" });
    await expect(resume).toContainText("62.5%");
    await resume.getByRole("button", { name: "Go to position" }).click();
    await expect(resume).toBeHidden();
    // The sample has 261 Readium positions. Positions 141 to 169 belong to ch03s02.
    await desktop.waitForChapter("ch03s02.xhtml");
    await expectPositionAnnouncement(reader, "Progression = 15/21");
    await reader.keyboard.press("Control+PageDown");
    await desktop.waitForChapter("ch03s03.xhtml");
    const { origin, credentials } = privateCatalog;
    await expect(async () => {
        const response = await fetch(origin + "/__test/state", { headers: { Authorization: "Basic " + credentials } });
        const state = await response.json() as { progression: number; requests: { lastPutStatus?: number } };
        expect(state.requests.lastPutStatus).toBe(200);
        // The viewport can start partway through the first position of the new chapter.
        expect(state.progression).toBeGreaterThanOrEqual(169 / 261);
        expect(state.progression).toBeLessThan(211 / 261);
    }).toPass({ timeout: 15_000 });
});
