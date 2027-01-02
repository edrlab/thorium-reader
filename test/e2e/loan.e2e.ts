import { expect } from "@playwright/test";
import type { PublicationView } from "readium-desktop/common/views/publication";
import { writeSelectionPublication } from "../accessibility/selectionPublications";
import { test } from "./fixtures";

test("the library distinguishes upcoming, active and expired loans and allows cancelling loan actions", async ({ desktop }, info) => {
    const titles = ["columns", "spread", "image"] as const;
    const files = await Promise.all(titles.map(async title => {
        const file = info.outputPath(title + ".epub");
        await writeSelectionPublication(file, title);
        return file;
    }));
    await desktop.importBook(files[0], ...files.slice(1));
    for (const title of titles) {
        await expect(desktop.library.getByRole("main").getByText(title, { exact: true }).first()).toBeVisible();
    }
    await desktop.restart();

    // Loan metadata exists only in these UI responses. The stored books remain ordinary EPUBs.
    const { library, app } = desktop;
    await library.context().setOffline(true);
    const win = await app.browserWindow(library);
    const releaseRefresh = await win.evaluateHandle(window => {
        const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
        const loans = new Map([
            ["columns", { status: "active", start: -1, end: 3.5 }],
            ["spread", { status: "ready", start: 1.5, end: 8.5 }],
            ["image", { status: "expired", start: -10, end: -1 }],
        ]);
        const display = (book: PublicationView) => {
            const loan = loans.get(book.documentTitle);
            if (!loan || book.lcp) return book;
            const active = loan.status === "active";
            const issued = date(-12);
            return {
                ...book,
                lcpRightsCopies: active ? 37 : 0,
                lcpRightsPrints: active ? [1, 3] : [],
                lcp: {
                    provider: "urn:test:library", issued, textHint: "",
                    rights: { start: date(loan.start), end: date(loan.end), copy: active ? 400 : 0, print: active ? 8 : 0 },
                    lsd: {
                        statusUrl: "urn:test:status",
                        lsdStatus: {
                            id: "urn:test:" + book.documentTitle, status: loan.status,
                            message: "", updated: { license: issued, status: issued },
                            links: active ? ["renew", "return"].map(rel => ({
                                rel, href: "urn:test:" + rel, type: "application/json",
                            })) : [],
                        },
                    },
                },
            };
        };
        const contents = window.webContents;
        const send = contents.send.bind(contents);
        const cached = new Set<string>();
        let release: () => void;
        const renewing = new Promise<void>(resolve => { release = resolve; });
        contents.send = (...[channel, ...args]: Parameters<Electron.WebContents["send"]>) => {
            const event = args[0];
            const action = event?.payload?.action;
            const api = action?.meta?.api;
            if (channel === "SYNC" && action?.type === "API_RESULT" && !action.error &&
                api?.moduleId === "publication" && action.payload) {
                let payload = action.payload;
                let defer = false;
                if (api.methodId === "findAll") {
                    payload = payload.map(display);
                } else if (api.methodId === "get" && api.requestId === "PUBINFO_READER_AND_LIB_REQUEST_ID") {
                    // Hold the license refresh until the test releases it.
                    const checked = cached.delete(payload.identifier);
                    if (!checked) cached.add(payload.identifier);
                    if (payload.documentTitle === "columns") {
                        payload = { ...display(payload), lcpRightsCopies: checked ? 38 : 37 };
                        defer = checked;
                    } else if (checked) {
                        payload = display(payload);
                    }
                }
                args[0] = { ...event, payload: { ...event.payload, action: { ...action, payload } } };
                if (defer) {
                    void renewing.then(() => send(channel, ...args));
                    return;
                }
            }
            send(channel, ...args);
        };
        return release;
    });

    await library.getByRole("button", { name: "All publications", exact: true }).click();
    const main = library.getByRole("main");
    await main.getByRole("button", { name: "Table", exact: true }).click();
    const rows = main.locator("tbody tr");
    await expect(rows).toHaveCount(3);
    await main.getByRole("button", { name: "Select columns to display" }).click();
    for (const name of ["Loan (remaining time)", "DRM"]) {
        const column = library.getByRole("checkbox", { name, exact: true });
        if (!await column.isChecked()) await column.press("Space");
    }
    await library.keyboard.press("Escape");
    const row = (title: string) => rows.filter({ has: library.getByText(title, { exact: true }) });
    await expect(row("columns")).toContainText("3 days");
    await expect(row("columns")).toContainText("LCP");
    await expect(row("spread")).toContainText("8 days");
    await row("image").getByTitle("Loan expired (Search)").press("Enter");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("image");
    const filter = main.getByRole("searchbox", { name: "Search (Loan (remaining time))" });
    await expect(filter).toHaveValue("Loan expired");
    await filter.fill("");
    await filter.press("Enter");
    await expect(rows).toHaveCount(3);

    const details = library.getByRole("dialog", { name: "About publication" });
    for (const title of titles) {
        await row(title).getByRole("button", { name: /Actions/ }).click();
        await library.getByRole("button", { name: "About publication", exact: true }).click();
        await expect(details.getByRole("heading", { name: "License (LCP)" })).toBeVisible();
        const read = details.getByRole("button", { name: "Read", exact: true });
        if (title === "columns") {
            await expect(read).toBeEnabled();
            await expect(details).toContainText("Copied characters: 37 / 400");
            await expect(details).toContainText("Printed pages: 2 / 8 [1,3]");
            await test.step.skip("TODO #4316: a license refresh keeps an open renewal confirmation mounted", async () => {
                await details.getByRole("button", { name: "Renew", exact: true }).click();
                const confirm = library.getByRole("alertdialog", { name: "Renew/extend loan?" });
                await expect(confirm).toContainText(title);
                await releaseRefresh.evaluate(release => release());
                await expect(library.getByText("38 / 400", { exact: true })).toBeVisible();
                await expect(confirm).toBeVisible();
                await confirm.getByRole("button", { name: "Cancel" }).click();
                await expect(confirm).toBeHidden();
            });
            await releaseRefresh.evaluate(release => release());
            await expect(details).toContainText("Copied characters: 38 / 400");
            for (const [action, prompt] of [["Renew", "Renew/extend loan?"], ["Return", "Return publication?"]]) {
                await details.getByRole("button", { name: action, exact: true }).click();
                const confirm = library.getByRole("alertdialog", { name: prompt });
                await expect(confirm).toContainText(title);
                await confirm.getByRole("button", { name: "Cancel" }).click();
                await expect(confirm).toBeHidden();
            }
        } else {
            await expect(details.getByRole("button", { name: /^(Renew|Return)$/ })).toHaveCount(0);
            await expect(details).toContainText("Copied characters: 0");
            if (title === "spread") {
                await expect(details).toContainText("Start: 1 day");
                await expect(details).toContainText("Remaining time: 8 days");
            } else {
                await expect(details).toContainText("This publication's LCP license is expired.");
                await expect(details).toContainText("Remaining time: Loan expired");
                await expect(read).toHaveCount(0);
            }
        }
        await details.getByRole("button", { name: "Close", exact: true }).click();
        await library.keyboard.press("Escape");
    }
});
