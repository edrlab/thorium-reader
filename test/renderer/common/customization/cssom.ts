import { JSDOM } from "jsdom";

// JSDOM implements stylesheet parsing on <style>, but lacks replaceSync.
export function profileCssGlobals(dom: JSDOM) {
    return {
        CSSRule: dom.window.CSSRule,
        CSSStyleSheet: class {
            public cssRules: CSSRuleList;

            public replaceSync(css: string) {
                const style = dom.window.document.createElement("style");
                style.textContent = css;
                dom.window.document.head.appendChild(style);
                try {
                    if (!style.sheet) throw new Error("CSS parsing failed");
                    this.cssRules = style.sheet.cssRules;
                } finally {
                    style.remove();
                }
            }
        },
    };
}
