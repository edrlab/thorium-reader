import { expect, test } from "@jest/globals";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";

const prepareSprite = require("../../scripts/webpack-loader-svg-metadata");

const directory = join(__dirname, "../../src/renderer/assets/icons");
const icons = readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter(file => !file.startsWith(".") && file.endsWith(".svg"));

test.each(icons)("%s keeps its graphics and accessible text without active metadata", (icon) => {
    const source = readFileSync(join(directory, icon), "utf8");
    const sprite = prepareSprite(source);
    const after = JSDOM.fragment(sprite);
    expect(after.querySelector("svg")).not.toBeNull();
    expect(after.querySelector("metadata *, sodipodi\\:namedview")).toBeNull();
    if (!source.includes("<metadata") && !source.includes("<sodipodi:namedview")) {
        expect(sprite).toBe(source);
        return;
    }
    const graphics = (doc: DocumentFragment) => Array.from(doc.querySelectorAll(
        "svg, title, desc, path, rect, line, polyline, polygon, circle, ellipse, text, use",
    ), (el) => ({
        tag: el.localName,
        attributes: Object.fromEntries(Array.from(el.attributes, attr => [attr.name, attr.value])),
        text: el.matches("title, desc, text") ? el.textContent : undefined,
    }));
    expect(graphics(after)).toEqual(graphics(JSDOM.fragment(source)));
    if (icon === "file-broken-icon.svg") {
        expect(after.querySelector("metadata")?.textContent).toContain("Jakub Jankiewicz");
        expect(after.querySelector("metadata")?.textContent).toContain("creativecommons.org/licenses/by-sa/3.0/");
    }
});
