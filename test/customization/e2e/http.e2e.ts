import { expect } from "@playwright/test";
import { test, versionQuery } from "./fixtures";

const modified = "Sun, 06 Nov 1994 08:49:37 GMT";
const etag = "W/\"edition-two\"";

for (const validator of ["ETag", "Last-Modified"]) {
    test(validator, async ({ profile }) => {
        const second = profile.pack(2);
        const third = profile.pack(3);
        profile.respond = (_request, res) => {
            res.setHeader("Last-Modified", modified);
            if (validator === "ETag") res.setHeader("ETag", etag);
            if (profile.requests.length === 1) res.end(second);
            else if (profile.requests.length === 2) res.writeHead(304).end();
            else res.writeHead(200, { ETag: "\"edition-three\"" }).end(third);
        };
        await profile.start(profile.pack(1));
        await profile.check.click();
        await expect(profile.status).toContainText("Profile updated");
        await profile.check.click();
        await expect(profile.status).toContainText("Up to date");
        await profile.assertInstalled(second);
        await profile.check.click();
        await expect(profile.status).toContainText("Profile updated");
        const condition = validator === "ETag" ? [etag, undefined] : [undefined, modified];
        expect(profile.requests.map(({ headers }) =>
            [headers["if-none-match"], headers["if-modified-since"]])).toEqual([[undefined, undefined], condition, condition]);
        await profile.assertInstalled(third);
    });
}

for (const [title, headers] of [
    ["Language variant", { Vary: "Accept-Encoding, Accept-Language", "Last-Modified": modified }],
    ["Wildcard variant", { Vary: "*", ETag: etag }],
    ["Future modification date", { Date: modified, "Last-Modified": "Mon, 07 Nov 1994 08:49:37 GMT" }],
] as const) {
    test(title, async ({ profile }) => {
        const first = profile.pack(1);
        const second = profile.pack(2);
        profile.respond = (_req, res) => res.writeHead(200, headers).end(first);
        await profile.start(first);
        await profile.check.click();
        await expect(profile.status).toContainText("Up to date");
        profile.respond = (_req, res) => res.end(second);
        await profile.check.click();
        await expect(profile.status).toContainText("Profile updated");
        expect(profile.requests[1].headers["if-none-match"]).toBeUndefined();
        expect(profile.requests[1].headers["if-modified-since"]).toBeUndefined();
        await profile.assertInstalled(second);
    });
}

test("New self URL", async ({ profile }) => {
    const second = profile.pack(2, { self: profile.origin + "/next" });
    profile.respond = (_req, res) => res.writeHead(200, { ETag: etag }).end(second);
    await profile.start(profile.pack(1));
    await profile.check.click();
    await expect(profile.status).toContainText("Profile updated");
    profile.respond = (_req, res) => res.writeHead(304).end();
    await profile.check.click();
    await expect(profile.status).toContainText("Could not check for updates");
    expect(profile.requests.map(({ url }) => url)).toEqual(["/profile" + versionQuery, "/next" + versionQuery]);
    expect(profile.requests[1].headers["if-none-match"]).toBeUndefined();
    await profile.assertInstalled(second);
});

test("Mismatched 304 validator", async ({ profile }) => {
    const first = profile.pack(1);
    profile.respond = (_req, res) => res.writeHead(200, { ETag: etag }).end(first);
    await profile.start(first);
    await profile.check.click();
    await expect(profile.status).toContainText("Up to date");
    profile.respond = (_req, res) => res.writeHead(304, { ETag: "\"different\"" }).end();
    await profile.check.click();
    await expect(profile.status).toContainText("Could not check for updates");
    expect(profile.requests[1].headers["if-none-match"]).toBe(etag);
    await profile.assertInstalled(first);
});

test("Redirect handling", async ({ profile }) => {
    const first = profile.pack(1);
    const second = profile.pack(2);
    const problem = JSON.stringify({ detail: "x".repeat(280_000) });
    profile.respond = (req, res) => {
        if (profile.requests.length === 1) res.writeHead(200, { ETag: "\"one\"" }).end(first);
        else if (req.url === "/profile" + versionQuery) {
            res.writeHead(302, { Location: "/mirror", "Content-Type": "application/problem+json" }).end(problem);
        } else if (profile.requests.length === 3) {
            res.writeHead(404, { "Content-Type": "application/problem+json" }).end(problem);
        } else res.end(second);
    };
    await profile.start(first);
    await profile.activate();
    await profile.dismissWelcome();
    await expect(profile.status).toContainText("Up to date");
    await profile.check.click();
    await expect(profile.status).toContainText("Could not check for updates");
    await expect(profile.status).not.toContainText("try again on");
    await profile.assertInstalled(first);
    await profile.page.getByRole("button", { name: "Try again " + profile.title }).click();
    await expect(profile.status).toContainText("Profile updated");
    expect(profile.requests.map((req) => [req.url, req.headers["if-none-match"]])).toEqual([
        ["/profile" + versionQuery, undefined], ["/profile" + versionQuery, "\"one\""], ["/mirror", undefined],
        ["/profile" + versionQuery, "\"one\""], ["/mirror", undefined],
    ]);
    await profile.assertInstalled(second);
});

test("OPDS session isolation", async ({ profile }) => {
    const links = [{
        rel: "catalog", href: profile.origin + "/catalog", title: "Test catalog",
        properties: { authenticate: { type: "application/opds-authentication+json", href: profile.origin + "/login" } },
    }];
    const first = profile.pack(1, { links });
    const second = profile.pack(2, { links });
    profile.respond = (req, res) => {
        if (req.url === "/login") {
            res.writeHead(302, { "Set-Cookie": "catalog=test-session; Path=/", Location: "/catalog" }).end();
        } else if (req.url === "/catalog") {
            res.writeHead(200, { "Content-Type": "application/opds+json" }).end(JSON.stringify({
                metadata: { title: "Test catalog" }, publications: [], links: [{ rel: "self", href: profile.origin + "/catalog" }],
            }));
        } else if (req.url === "/profile" + versionQuery) {
            res.end(profile.requests.filter(({ url }) => url === "/profile" + versionQuery).length === 1 ? first : second);
        } else res.writeHead(404).end();
    };
    await profile.start(first);
    await profile.activate();
    await profile.dismissWelcome();
    await expect(profile.status).toContainText("Up to date");
    await expect.poll(() => profile.requests.find(({ url }) => url === "/catalog")?.headers.cookie).toContain("catalog=test-session");
    await profile.check.click();
    await expect(profile.status).toContainText("Profile updated");
    const downloads = profile.requests.filter(({ url }) => url === "/profile" + versionQuery);
    expect(downloads).toHaveLength(2);
    for (const { headers } of downloads) {
        expect(headers.cookie).toBeUndefined();
        expect(headers.authorization).toBeUndefined();
    }
    expect(profile.requests.filter(({ url }) => url === "/login")).toHaveLength(1);
    await profile.assertInstalled(second);
});
