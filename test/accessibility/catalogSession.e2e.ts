import { expect } from "@playwright/test";
import { once } from "node:events";
import { createServer } from "node:http";
import { applyTextSpacing, setAppZoom, test } from "./fixtures";

const catalog = "Municipal lending library";
const feedType = "application/opds+json";
const bookType = "application/opds-publication+json";
const login = "Numéro de carte de la bibliothèque municipale";
const password = "Mot de passe de votre espace personnel";
const borrow = "http://opds-spec.org/acquisition/borrow";
const loan = { metadata: { title: "Available volume" }, links: [{ rel: borrow, href: "/borrow", type: bookType }] };
const hold = { metadata: { title: "Waiting list" }, links: [{
    rel: borrow, href: "/hold", type: bookType, properties: { availability: { state: "unavailable" } },
}] };

test("OPDS sign-in, session expiry, loan and hold controls work against a local lending catalog", async ({ app, library, reader }) => {
    let active = "initial";
    let expired = false;
    let cancellations = 0;
    const actions: string[] = [];
    const server = createServer((request, response) => {
        const url = new URL(request.url, "http://" + request.headers.host);
        const auth = request.headers.authorization;
        const send = (body: object, type = feedType, status = 200) =>
            response.writeHead(status, { "Content-Type": type }).end(JSON.stringify(body));
        if (auth !== "Basic " + Buffer.from("visitor:" + active).toString("base64")) {
            if (url.pathname === "/shelf" && auth) expired = true;
            send({ id: url.origin, title: catalog, authentication: [
                { type: "http://opds-spec.org/auth/basic", labels: { login, password } },
            ] }, "application/opds-authentication+json", 401);
            return;
        }
        const links = [{ rel: "self", href: url.href, type: feedType }];
        if (url.pathname === "/catalog") {
            send({ metadata: { title: catalog }, links, navigation: [{ title: "Loans and holds", href: "/shelf", type: feedType }] });
        } else if (url.pathname === "/shelf") {
            send({ metadata: { title: "Loans and holds" }, links, publications: [loan, hold] });
        } else if (url.pathname === "/hold" && request.method === "DELETE") {
            actions.push("cancel");
            if (++cancellations === 1) {
                send({ title: "Unavailable" }, "application/problem+json", 503);
            } else {
                response.writeHead(204).end();
            }
        } else if (url.pathname === "/hold") {
            actions.push("hold");
            send({ metadata: hold.metadata, links: [{
                rel: borrow, href: "/hold", type: bookType, properties: { availability: { state: "reserved" }, cancellable: true },
            }] }, bookType);
        } else if (url.pathname === "/borrow") {
            actions.push("borrow");
            send({ metadata: loan.metadata, links: [
                { rel: "http://librarysimplified.org/terms/rel/revoke", href: "/return", type: feedType },
            ] }, bookType);
        } else if (url.pathname === "/return") {
            actions.push("return");
            send({ metadata: { title: "Loans returned" }, links, publications: [] });
        } else {
            response.writeHead(404).end();
        }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
        const address = server.address();
        if (!address || typeof address === "string") throw new Error("Missing OPDS fixture address");
        await reader.getByRole("button", { name: /Close this reading window/ }).click();
        await library.bringToFront();
        const main = library.getByRole("main");
        await library.getByRole("button", { name: "Catalogs", exact: true }).press("Enter");
        await main.getByRole("button", { name: "Add OPDS feed" }).click();
        const add = library.getByRole("dialog", { name: "Add OPDS feed" });
        await add.getByRole("textbox", { name: "Name:" }).fill(catalog);
        await add.getByRole("textbox", { name: "Link:" }).fill("http://127.0.0.1:" + address.port + "/catalog");
        await add.getByRole("button", { name: "Add", exact: true }).click();
        await main.getByRole("link", { name: catalog, exact: true }).press("Enter");
        const results = main.locator("#opds_browserResults");
        const user = results.getByLabel(login, { exact: true });
        const secret = results.getByLabel(password, { exact: true });
        const submit = results.getByRole("button", { name: "Login", exact: true });
        await expect(results.getByRole("heading", { name: "Login", level: 2 })).toBeVisible();
        await expect(secret).toHaveAttribute("type", "password");
        await applyTextSpacing(library);
        for (const zoom of [2, 4] as const) {
            await setAppZoom(app, library, zoom);
            await expect.poll(() => results.evaluate(el => Array.from(el.querySelectorAll("form, label, input, button"))
                .filter(item => item.scrollWidth > item.clientWidth + 1).map(item => item.tagName))).toEqual([]);
            await user.press("Tab");
            await expect(secret).toBeFocused();
            await secret.press("Tab");
            await expect(submit).toBeFocused();
            await expect(submit).toBeInViewport({ ratio: 0.9 });
        }
        const signIn = async (value: string) => {
            await user.fill("visitor");
            await secret.fill(value);
            await secret.press("Enter");
        };
        await signIn("rejected");
        await expect(results.getByRole("alert")).toContainText("Unable to sign in");
        await expect(secret).toHaveValue("");
        await signIn(active);
        const shelf = results.getByRole("link", { name: "Loans and holds" });
        await expect(shelf).toBeVisible();
        active = "renewed";
        await shelf.press("Enter");
        await expect(user).toBeVisible();
        await expect(secret).toHaveValue("");
        expect(expired).toBe(true);
        await signIn(active);
        const waiting = results.getByRole("button", { name: "Waiting list", exact: true });
        await waiting.press("Enter");
        const info = library.getByRole("dialog", { name: "About publication" });
        await info.getByRole("button", { name: "Place a hold" }).press("Enter");
        const cancel = info.getByRole("button", { name: "Cancel hold" });
        await cancel.press("Enter");
        await expect(info.getByRole("alert")).toContainText("Unable to cancel this hold");
        await expect(cancel).toBeEnabled();
        await cancel.press("Space");
        await expect(info).toBeHidden();
        await results.getByRole("button", { name: "Available volume", exact: true }).press("Enter");
        await info.getByRole("button", { name: "Borrow publication" }).press("Enter");
        await info.getByRole("button", { name: "Revoke loan" }).press("Enter");
        await expect(results.getByRole("heading", { name: "No publication found", level: 2 })).toBeVisible();
        await expect(results.getByRole("status")).toHaveText("No publication found");
        await expect(results.getByRole("list")).toHaveCount(0);
        expect(actions).toEqual(["hold", "cancel", "cancel", "borrow", "return"]);
    } finally {
        server.close();
    }
});
