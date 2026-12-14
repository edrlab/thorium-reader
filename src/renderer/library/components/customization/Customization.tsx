// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import DOMPurify from "dompurify";
import * as React from "react";
import { Navigate, useParams } from "react-router-dom";

import { convertMultiLangStringToString } from "readium-desktop/common/language-string";
import { profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import { selectActiveProfile } from "readium-desktop/common/redux/states/customization";
import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";
import * as styles from "readium-desktop/renderer/assets/styles/components/profileScreen.scss";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { resolveProfileScreenLink } from "../../customization/route";
import { resolveProfileDocumentResources } from "readium-desktop/renderer/common/customization/profileResourceUrl";
import { restoreProfileStylesToBody } from "../../customization/profileScreenHtml";
import { profileCssIsSafeAndScoped } from "../../customization/style";
import PublicationAddButton from "../catalog/PublicationAddButton";
import LibraryLayout from "../layout/LibraryLayout";

const secondaryHeader = <span style={{ display: "flex", justifyContent: "end", alignItems: "end", height: "53px", borderBottom: "1px solid var(--color-gray-250)", paddingBottom: "30px" }}><PublicationAddButton /></span>;

type TProfileScreenState =
    | { status: "ready"; url: string; html: string }
    | { status: "error"; url: string };

export function prepareProfileScreenHtml(
    rawHtmlContent: string,
    screenHref: string,
    customizationBaseUrl: string,
): string | undefined {
    // Profile packages are controlled and signed, so the page remains in the
    // regular DOM instead of a Shadow DOM. This preserves Thorium's theme,
    // focus management, accessibility landmarks, and link handling. Isolation
    // is enforced by sanitizing the HTML and requiring retained stylesheet
    // selectors to remain below .custom-profile-screen. Inline style
    // attributes are local to their element, while Thorium's !important rules
    // still enforce the application font and standard text sizes.
    const sanitizedHtml = DOMPurify.sanitize(rawHtmlContent, {
        FORCE_BODY: true,
        FORBID_ATTR: ["srcdoc"], // additive, keeps DOMPurify's default deny-list (unlike ALLOWED_ATTR allow-list wholesale replacement)
        FORBID_TAGS: ["base", "embed", "iframe", "link", "object", "script"], // additive, keeps DOMPurify's default deny-list (unlike ALLOWED_TAGS allow-list wholesale replacement)
    });
    const parsedDocument = new DOMParser().parseFromString(sanitizedHtml, "text/html");

    const profileStyles = Array.from(parsedDocument.querySelectorAll("style"));
    if (profileStyles.some(
        (style) => !profileCssIsSafeAndScoped(style.textContent || ""),
    )) {
        return undefined;
    }
    resolveProfileDocumentResources(parsedDocument, screenHref, customizationBaseUrl);
    restoreProfileStylesToBody(parsedDocument);

    // LibraryLayout already owns the page's main landmark.
    for (const nestedMain of Array.from(parsedDocument.body.querySelectorAll("main"))) {
        const section = parsedDocument.createElement("section");
        for (const attribute of Array.from(nestedMain.attributes)) {
            section.setAttribute(attribute.name, attribute.value);
        }
        section.classList.add("profile-content");
        while (nestedMain.firstChild) {
            section.appendChild(nestedMain.firstChild);
        }
        nestedMain.replaceWith(section);
    }

    if (parsedDocument.body.querySelectorAll("h1").length !== 1) {
        return undefined;
    }

    return parsedDocument.body.innerHTML;
}

const ProfileScreen = ({ baseUrl, href, language }: { baseUrl: string; href: string; language: string }) => {
    const [__] = useTranslator();
    const contentRef = React.useRef<HTMLDivElement>(null);
    const [screen, setScreen] = React.useState<TProfileScreenState>();
    const initialFocus = React.useRef<Element>(document.activeElement);
    const focusedId = React.useRef<string>(undefined);
    const url = profileAssetUrl(baseUrl, href);

    React.useEffect(() => {
        const controller = new AbortController();
        // Retain the current document and scroll position until the new revision is ready.
        fetch(url, { signal: controller.signal })
            .then((response) => {
                if (!response.ok) {
                    throw new Error(response.statusText || `${response.status}`);
                }
                return response.text();
            })
            .then((rawHtmlContent) => {
                if (controller.signal.aborted) {
                    return;
                }
                const html = rawHtmlContent && prepareProfileScreenHtml(rawHtmlContent, href, baseUrl);
                const focused = document.activeElement;
                focusedId.current = contentRef.current?.contains(focused) ? focused.id : undefined;
                setScreen(html ? { status: "ready", html, url } : { status: "error", url });
            })
            .catch((error) => {
                if (controller.signal.aborted || error?.name === "AbortError") {
                    return;
                }
                console.error("Error loading profile screen:", error);
                setScreen({ status: "error", url });
            });

        return () => controller.abort();
    }, [baseUrl, href, url]);

    React.useLayoutEffect(() => {
        if (screen?.status !== "ready") return;
        const content = contentRef.current;
        const focused = document.activeElement;
        const focusOnEntry = initialFocus.current && (initialFocus.current === focused || focused === document.body);
        const restoreFocus = focusedId.current !== undefined && (focused === document.body || content.contains(focused));
        initialFocus.current = undefined;
        if (!focusOnEntry && !restoreFocus) return;
        const previous = focusedId.current && document.getElementById(focusedId.current);
        const heading = content.querySelector<HTMLElement>("h1");
        heading.tabIndex = -1;
        if (previous && content.contains(previous)) {
            previous.focus({ preventScroll: true });
            if (document.activeElement === previous) return;
        }
        heading.focus({ preventScroll: true });
    }, [screen]);

    return (
        <div aria-busy={screen?.url !== url} className={`custom-profile-screen ${styles.profile_screen}`} lang={language} ref={contentRef}>
            {!screen && <div aria-hidden="true" className={styles.loading} />}
            {screen?.status === "error" && <p role="alert">{__("opds.network.error")}</p>}
            {screen?.status === "ready" && <div dangerouslySetInnerHTML={{ __html: screen.html }} />}
        </div>
    );
};

const CustomizationPage = () => {
    const [__] = useTranslator();
    const { screenId } = useParams<{ screenId: string }>();
    const active = useSelector(selectActiveProfile);
    const locale = useSelector((state: ILibraryRootState) => state.i18n.locale);
    const screenLink = screenId && resolveProfileScreenLink(active?.presentation, locale, screenId);
    if (!screenLink || !active) {
        return <Navigate to="/home" replace />;
    }

    const title = convertMultiLangStringToString(screenLink.title, locale) || __("catalog.customization.fallback.screen");
    return (
        <LibraryLayout page={title} secondaryHeader={secondaryHeader}>
            <ProfileScreen
                key={JSON.stringify([active.id, screenId])}
                baseUrl={profileBaseUrl(active.id, active.revision)}
                href={screenLink.href}
                language={screenLink.language || locale}
            />
        </LibraryLayout>
    );
};

export default CustomizationPage;
