// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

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
import { prepareProfileDocument } from "readium-desktop/renderer/common/customization/profileDocument";
import { ProfileDocument } from "readium-desktop/renderer/common/components/ProfileDocument";
import PublicationAddButton from "../catalog/PublicationAddButton";
import LibraryLayout from "../layout/LibraryLayout";

const secondaryHeader = <span style={{ display: "flex", justifyContent: "end", alignItems: "end", height: "53px", borderBottom: "1px solid var(--color-gray-250)", paddingBottom: "30px" }}><PublicationAddButton /></span>;

type TProfileScreenState =
    | { status: "ready"; url: string; content: DocumentFragment }
    | { status: "error"; url: string };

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
                const content = prepareProfileDocument(rawHtmlContent, href, baseUrl, "screen");
                const focused = document.activeElement;
                focusedId.current = contentRef.current?.contains(focused) ? focused.id : undefined;
                setScreen(content ? { status: "ready", content, url } : { status: "error", url });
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
        <div style={{ contain: "paint", overflowX: "auto" }} aria-busy={screen?.url !== url} lang={language} ref={contentRef}>
            <div className={`custom-profile-screen ${styles.profile_screen}`}>
                {!screen && <div aria-hidden="true" className={styles.loading} />}
                {screen?.status === "error" && <p role="alert">{__("opds.network.error")}</p>}
                {screen?.status === "ready" && <ProfileDocument content={screen.content} />}
            </div>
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
