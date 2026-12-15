// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { tokenize, TokenType } from "@csstools/css-tokenizer";
import { profileAssetUrl } from "readium-desktop/common/readium/customization/profileUrl";

const PROFILE_ASSET_ORIGIN = "https://profile.invalid";

export function resolveProfileAssetUrl(
    assetUrl: string,
    screenHref: string,
    customizationBaseUrl: string,
): string | undefined {
    assetUrl = assetUrl.trim();
    if (!assetUrl) return undefined;
    if (assetUrl.startsWith("#") || /^data:(?:image|audio|video)\//i.test(assetUrl)) {
        return assetUrl;
    }
    if (/^[a-z][a-z0-9+.-]*:|^[/\\]{2}/i.test(assetUrl)) return undefined;
    try {
        // The manifest names a literal ZIP entry. Only references inside it use URL syntax.
        const screenPath = screenHref.split("/").map(encodeURIComponent).join("/");
        const screenUrl = new URL(screenPath, `${PROFILE_ASSET_ORIGIN}/`);
        const resolvedAssetUrl = new URL(assetUrl, screenUrl);
        if (resolvedAssetUrl.origin !== PROFILE_ASSET_ORIGIN) {
            return undefined;
        }

        const assetPath = decodeURIComponent(resolvedAssetUrl.pathname).replace(/^\/+/, "");
        return profileAssetUrl(customizationBaseUrl, assetPath) + resolvedAssetUrl.search + resolvedAssetUrl.hash;
    } catch {
        return undefined;
    }
}

export function resolveProfileSrcset(
    srcset: string,
    screenHref: string,
    customizationBaseUrl: string,
): string {
    // Follow srcset's token boundaries: commas can be part of a URL (notably
    // data URLs), while descriptors end at a comma outside parentheses.
    let position = 0;
    const candidates: string[] = [];
    while (position < srcset.length) {
        while (/[\t\n\f\r ,]/.test(srcset[position] || "") && position < srcset.length) {
            position++;
        }
        const start = position;
        while (position < srcset.length && !/[\t\n\f\r ]/.test(srcset[position])) {
            position++;
        }
        const token = srcset.slice(start, position);
        if (!token) {
            break;
        }
        const url = token.replace(/,+$/, "");
        let descriptors = "";
        if (!token.endsWith(",")) {
            const descriptorStart = position;
            let parentheses = 0;
            while (position < srcset.length) {
                const character = srcset[position];
                if (character === "," && parentheses === 0) {
                    break;
                }
                if (character === "(") {
                    parentheses++;
                } else if (character === ")") {
                    parentheses = Math.max(0, parentheses - 1);
                }
                position++;
            }
            descriptors = srcset.slice(descriptorStart, position).trim();
        }
        const resolved = resolveProfileAssetUrl(url, screenHref, customizationBaseUrl);
        if (resolved && !descriptors.includes(",")) {
            candidates.push(`${resolved}${descriptors ? ` ${descriptors}` : ""}`);
        }
    }
    return candidates.join(", ");
}

const stringSources = new Set(["url", "src", "image", "image-set", "-webkit-image-set"]);

// Inspect the whole declaration block. Chromium can return empty longhand
// values for a shorthand like background when it contains var().
export function resolveProfileCssUrls(
    css: string,
    screenHref: string,
    customizationBaseUrl: string,
): string {
    const functions: string[] = [];
    const output: string[] = [];
    let declaration = "";
    let blocked = false;
    for (const token of tokenize({ css })) {
        if (token[0] === TokenType.Semicolon || token[0] === TokenType.EOF) {
            if (functions.length) return "";
            if (!blocked) output.push(declaration + token[1]);
            declaration = "";
            blocked = false;
            continue;
        }
        if (token[0] === TokenType.BadURL || token[0] === TokenType.BadString ||
            token[0] === TokenType.OpenCurly || token[0] === TokenType.CloseCurly) return "";
        const parent = functions[functions.length - 1];
        if (token[0] === TokenType.Function) {
            const name = token[4].value.toLowerCase();
            // String-valued image sources must be literal, not supplied by a variable.
            if (stringSources.has(parent) && name !== "url" && name !== "type") blocked = true;
            functions.push(name);
        } else if (token[0] === TokenType.OpenParen) {
            functions.push("");
        } else if (token[0] === TokenType.CloseParen) {
            functions.pop();
        } else if (token[0] === TokenType.URL || (token[0] === TokenType.String && stringSources.has(parent))) {
            const url = token[4].value;
            const resolved = resolveProfileAssetUrl(url, screenHref, customizationBaseUrl);
            if (!resolved) {
                blocked = true;
            } else if (resolved !== url) {
                const quoted = JSON.stringify(resolved);
                declaration += token[0] === TokenType.URL ? `url(${quoted})` : quoted;
                continue;
            }
        }
        declaration += token[1];
    }
    return output.join("");
}

export function resolveProfileDocumentResources(
    content: DocumentFragment,
    screenHref: string,
    customizationBaseUrl: string,
): void {
    for (const attribute of ["src", "poster", "srcset"]) {
        const resolve = attribute === "srcset" ? resolveProfileSrcset : resolveProfileAssetUrl;
        for (const element of Array.from(content.querySelectorAll(`[${attribute}]`))) {
            const resolved = resolve(element.getAttribute(attribute), screenHref, customizationBaseUrl);
            if (resolved) element.setAttribute(attribute, resolved);
            else element.removeAttribute(attribute);
        }
    }
    for (const element of Array.from(content.querySelectorAll<HTMLElement>("[style]"))) {
        element.style.cssText = resolveProfileCssUrls(element.style.cssText, screenHref, customizationBaseUrl);
    }
}
