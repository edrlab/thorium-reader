import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { JSDOM } from "jsdom";
import { profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import { profileCssGlobals } from "./cssom";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
const globals = new Map<string, PropertyDescriptor | undefined>();
let prepare: typeof import("readium-desktop/renderer/common/customization/profileDocument").prepareProfileDocument;
const base = profileBaseUrl("urn:profile", "a".repeat(64));
const screen = "welcome-screen/welcome-screen.html";
const asset = (path: string) => base + Buffer.from(path).toString("base64url");

beforeAll(() => {
    for (const [key, value] of Object.entries({
        window: dom.window,
        document: dom.window.document,
        ...profileCssGlobals(dom),
    })) {
        globals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    // DOMPurify binds to the renderer window when its module is initialized.
    prepare = (require("readium-desktop/renderer/common/customization/profileDocument") as
        typeof import("readium-desktop/renderer/common/customization/profileDocument")).prepareProfileDocument;
});

afterAll(() => {
    dom.window.close();
    for (const [key, descriptor] of globals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
    }
});

describe("profile document rendering", () => {
    it("keeps the HTML content and drops unsupported welcome styles while rejecting the same navigation page", () => {
        const html = `<head><style>@keyframes global { to { opacity: 0; } }</style></head>
            <body><style>@media screen { h1, button { color: red; } }</style>
            <h1>Welcome</h1><a href="https://example.test/">Learn more</a></body>`;
        const welcome = prepare(html, screen, base, "welcome-screen");
        expect(welcome.querySelectorAll("style")).toHaveLength(1);
        expect(welcome.querySelector("style").textContent).toMatch(/^@scope \{\s*@media screen/);
        expect(welcome.querySelector("h1").textContent).toBe("Welcome");
        expect(prepare(html, screen, base, "screen")).toBeUndefined();
    });

    it("retains scoped head styles and accessible landmarks without reinterpreting text as HTML", () => {
        const page = prepare(`<head><style>.custom-profile-screen h1 { color: red; }</style></head>
            <body><main id="intro" class="card" aria-labelledby="title" onclick="alert(1)">
                <h1 id="title">Help</h1><p>&lt;img src="example.png"&gt;</p>
                <a href="javascript:alert(1)" autofocus>More</a>
                <form><label for="wizardCheckbox">Label</label></form>
                <button command="show-modal" commandfor="host" popovertarget="host">Action</button>
                <iframe srcdoc="hidden"></iframe><script>alert(1)</script>
            </main></body>`, screen, base, "screen");
        expect(page.querySelector("style").textContent).toContain(".custom-profile-screen h1");
        expect(page.querySelector("section#intro.profile-content.card").getAttribute("aria-labelledby")).toBe("title");
        expect(page.querySelector("p").textContent).toBe('<img src="example.png">');
        expect(page.querySelector("main, img, iframe, script, form, [for], [onclick], [href], [autofocus]")).toBeNull();
        expect(page.querySelector("button").attributes).toHaveLength(0);
    });

    it("resolves the logo from the welcome document's folder after sanitizing the markup", () => {
        const document = prepare(`<!doctype html><html><head><base href="https://untrusted.test/"></head><body>
            <h1>Welcome</h1><script>alert(1)</script>
            <img src="../images/logo.svg" alt="Packaged profile logo" onerror="alert(1)">
            <img src="/images/caf%C3%A9%20logo.png?v=2#icon" alt="Second logo">
        </body></html>`, screen, base, "welcome-screen");
        const images = document.querySelectorAll("img");
        expect(images[0].getAttribute("src")).toBe(asset("images/logo.svg"));
        expect(images[0].alt).toBe("Packaged profile logo");
        expect(images[1].getAttribute("src")).toBe(`${asset("images/café logo.png")}?v=2#icon`);
        expect(document.querySelector("h1")?.textContent).toBe("Welcome");
        expect(document.querySelector("base, script, [onerror]")).toBeNull();
    });

    it("keeps local picture candidates, CSS assets and links while dropping automatic remote loads", () => {
        const document = prepare(`<section>
            <style>.welcome { background: url(../images/background.png); }</style>
            <picture><source srcset="../images/small.svg 1x, ../images/large.svg 2x">
                <img src="https://example.test/logo.svg" srcset="../images/logo.svg 1x, https://example.test/logo-large.svg 2x">
            </picture>
            <div class="welcome" style="background-image:url(../images/tile.png);filter:url(#filter)"></div>
            <video poster="//example.test/poster.png" src="https://example.test/clip.mp4"></video>
            <p style="color: red; background-image: url(https://example.test/tile.png)">Title</p>
            <a href="https://example.test/">More information</a>
        </section>`, screen, base, "welcome-screen");
        expect(document.querySelector("source").getAttribute("srcset"))
            .toBe(`${asset("images/small.svg")} 1x, ${asset("images/large.svg")} 2x`);
        expect(document.querySelector("img").hasAttribute("src")).toBe(false);
        expect(document.querySelector("video[src], video[poster]")).toBeNull();
        expect(document.querySelector("p").style.color).toBe("red");
        expect(document.querySelector("p").style.backgroundImage).toBe("");
        expect(document.querySelector("img").getAttribute("srcset"))
            .toBe(`${asset("images/logo.svg")} 1x`);
        expect(document.querySelector("style").parentNode).toBe(document);
        expect(document.querySelector("style").textContent).toContain("@scope {");
        expect(document.querySelector("style").textContent).toContain(asset("images/background.png"));
        const welcome = document.querySelector<HTMLElement>(".welcome");
        expect(welcome.style.backgroundImage).toContain(asset("images/tile.png"));
        expect(welcome.style.filter).toContain("#filter");
        expect(document.querySelector("a").getAttribute("href")).toBe("https://example.test/");
    });

    it("uses the current profile and localized HTML path instead of the host application's document URL", () => {
        const otherBase = profileBaseUrl("urn:other-profile", "b".repeat(64));
        const document = prepare('<h1>Bienvenue</h1><img src="../../images/logo.svg">', "localized/fr/welcome.html", otherBase, "welcome-screen");
        expect(document.querySelector("img").getAttribute("src"))
            .toBe(otherBase + Buffer.from("images/logo.svg").toString("base64url"));
    });
});
