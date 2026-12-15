// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { profileSelectorListTargetsProfileScreen } from "./selectorCssParser";
import { resolveProfileCssUrls } from "./profileResourceUrl";

// Only these grouping rules have local effects. Named rules such as
// @keyframes can affect the whole document, even inside an @scope.
const prepareRules = (rules: CSSRuleList, welcome: boolean, screenHref: string, baseUrl: string): boolean =>
    Array.from(rules).every((rule) => {
        if (rule.type === CSSRule.STYLE_RULE) {
            const style = rule as CSSStyleRule;
            // A nested selector does not necessarily stay below its parent.
            if (style.cssRules?.length || (!welcome && !profileSelectorListTargetsProfileScreen(style.selectorText))) return false;
            style.style.cssText = resolveProfileCssUrls(style.style.cssText, screenHref, baseUrl);
            return true;
        }
        if (rule.type === CSSRule.MEDIA_RULE || rule.type === CSSRule.SUPPORTS_RULE) {
            const nested = (rule as CSSGroupingRule).cssRules;
            return nested.length > 0 && prepareRules(nested, welcome, screenHref, baseUrl);
        }
        return false;
    });

export function prepareProfileCss(
    cssText: string,
    target: "screen" | "welcome-screen",
    screenHref: string,
    baseUrl: string,
): string | undefined {
    // DOMPurify sanitizes markup and element attributes, but it does not
    // provide stylesheet isolation. Block CSS that can load another
    // stylesheet or font, plus legacy executable URL forms, before parsing.
    if (
        /@(?:font-face|import)\b/i.test(cssText) ||
        /expression\s*\(/i.test(cssText) ||
        /url\s*\(\s*["']?\s*javascript:/i.test(cssText)
    ) {
        return undefined;
    }

    try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(cssText);
        const welcome = target === "welcome-screen";
        if (!prepareRules(sheet.cssRules, welcome, screenHref, baseUrl)) return undefined;

        // Emit only parsed rules. The implicit scope root is the style element's parent.
        const css = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
        return welcome ? `@scope {\n${css}\n}` : css;
    } catch {
        return undefined;
    }
}
