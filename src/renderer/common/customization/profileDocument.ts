// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import DOMPurify from "dompurify";
import { resolveProfileDocumentResources } from "./profileResourceUrl";
import { prepareProfileCss } from "./style";

export function prepareProfileDocument(
    rawHtmlContent: string,
    screenHref: string,
    customizationBaseUrl: string,
    target: "screen" | "welcome-screen",
): DocumentFragment | undefined {
    const content = DOMPurify.sanitize(rawHtmlContent, {
        FORCE_BODY: true,
        RETURN_DOM_FRAGMENT: true,
        USE_PROFILES: { html: true },
        FORBID_ATTR: [
            "autofocus", "background", "command", "commandfor", "for", "form", "formaction",
            "ping", "popovertarget", "popovertargetaction", "srcdoc",
        ],
        FORBID_TAGS: ["base", "embed", "form", "iframe", "link", "object", "script", "template"],
    });
    if (!content?.hasChildNodes()) return undefined;

    resolveProfileDocumentResources(content, screenHref, customizationBaseUrl);
    const styles = Array.from(content.querySelectorAll("style"));
    for (const style of styles) {
        const css = prepareProfileCss(style.textContent || "", target, screenHref, customizationBaseUrl);
        if (css === undefined) {
            if (target === "screen") return undefined;
            style.remove();
        } else {
            style.textContent = css;
        }
    }
    if (target === "welcome-screen") {
        // Scope all retained sheets to the welcome container, regardless of their original position.
        content.prepend(...content.querySelectorAll("style"));
        return content.hasChildNodes() ? content : undefined;
    }

    if (content.querySelectorAll("h1").length !== 1) return undefined;
    // LibraryLayout already owns the page's main landmark.
    for (const main of Array.from(content.querySelectorAll("main"))) {
        const section = content.ownerDocument.createElement("section");
        for (const attribute of Array.from(main.attributes)) {
            section.setAttribute(attribute.name, attribute.value);
        }
        section.classList.add("profile-content");
        while (main.firstChild) section.appendChild(main.firstChild);
        main.replaceWith(section);
    }
    return content;
}
