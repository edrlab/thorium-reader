import { expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";

const prepareSprite = require("../../scripts/webpack-loader-svg-metadata");

test.each(["file-broken-icon", "add-alone", "download"])("%s retains attribution and geometry when inlined", (icon) => {
    const source = readFileSync(join(__dirname, "../../src/renderer/assets/icons", icon + ".svg"), "utf8");
    const before = new JSDOM(source).window.document;
    const after = new JSDOM(prepareSprite(source)).window.document;
    expect(after.querySelector("metadata *")).toBeNull();
    expect(after.getElementsByTagName("sodipodi:namedview")).toHaveLength(0);
    for (const selector of ["title", "desc", "path"]) {
        const content = (doc: Document) => Array.from(doc.querySelectorAll(selector), (el) => el.getAttribute("d") ?? el.textContent);
        expect(content(after)).toEqual(content(before));
    }
    if (icon === "file-broken-icon") {
        expect(after.querySelector("metadata")?.textContent).toContain("Jakub Jankiewicz");
        expect(after.querySelector("metadata")?.textContent).toContain("creativecommons.org/licenses/by-sa/3.0/");
    }
});
