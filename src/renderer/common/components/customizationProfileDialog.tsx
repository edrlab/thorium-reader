// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import * as stylesAlertModals from "readium-desktop/renderer/assets/styles/components/alert.modals.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import * as stylesModals from "readium-desktop/renderer/assets/styles/components/modals.scss";
import * as stylesGlobal from "readium-desktop/renderer/assets/styles/global.scss";
import * as AlertDialog from "readium-desktop/renderer/common/components/AlertDialog";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { convertMultiLangStringToString } from "readium-desktop/common/language-string";
import { customizationActions } from "readium-desktop/common/redux/actions";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import * as QuitIcon from "readium-desktop/renderer/assets/icons/close-icon.svg";
import * as CheckIcon from "readium-desktop/renderer/assets/icons/singlecheck-icon.svg";

import { profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import { prepareProfileWelcomeScreenHtml } from "readium-desktop/renderer/common/customization/welcomeScreenHtml";
import { selectActiveProfile } from "readium-desktop/common/redux/states/customization";
import Loader from "./Loader";

export const CustomizationProfileDialog: React.FC = () => {
    const { lock, history, welcomeScreen } = useSelector((state: ICommonRootState) => state.customization);
    const active = useSelector(selectActiveProfile);
    const locale = useSelector((state: ICommonRootState) => state.i18n.locale);
    const dispatch = useDispatch();
    const [__] = useTranslator();

    const profile = welcomeScreen.enable ? active : undefined;
    const manifest = profile?.presentation;
    const baseUrl = profile && profileBaseUrl(profile.id, profile.revision);
    const image = manifest?.images?.find((link) => link.rel === "welcome-screen");
    const links = manifest?.links?.filter((link) => link.rel === "welcome-screen" && (!link.type || link.type === "text/html"));
    const href = links?.find((link) => link.language === locale)?.href ||
        links?.find((link) => link.language === "en" || !link.language)?.href;
    const url = href && profileAssetUrl(baseUrl, href);
    const [welcome, setWelcome] = React.useState<{ url: string; html: string }>();
    const dangerousInnerHTML_WelcomeScreenSanitized = url && welcome?.url === url ? welcome.html : "";
    const loading = !!url && welcome?.url !== url;

    React.useEffect(() => {
        if (!url) {
            setWelcome(undefined);
            return undefined;
        }
        const controller = new AbortController();
        fetch(url, { signal: controller.signal })
            .then((response) => {
                if (!response.ok) throw new Error(response.statusText || String(response.status));
                return response.text();
            })
            .then((html) => {
                if (controller.signal.aborted) return;
                setWelcome({ url, html: prepareProfileWelcomeScreenHtml(html, href, baseUrl) });
            })
            .catch((error) => {
                if (controller.signal.aborted) return;
                console.error("Error loading profile welcome screen:", error);
                setWelcome({ url, html: "" });
            });
        return () => controller.abort();
    }, [baseUrl, href, url]);

    const [choice, setChoice] = React.useState<{ id: string; checked: boolean }>();
    React.useEffect(() => {
        setChoice(undefined);
    }, [profile?.id]);
    const checked = profile && (choice?.id === profile.id
        ? choice.checked
        : history.some((entry) => entry.id === profile.id && entry.version === undefined));
    const displayed = React.useRef<{ id: string; version: number }>(undefined);
    React.useLayoutEffect(() => {
        // A replacement may still be loading when the user dismisses the previous welcome.
        if (profile && (!url || dangerousInnerHTML_WelcomeScreenSanitized)) {
            displayed.current = { id: profile.id, version: profile.version };
        } else if (displayed.current?.id !== profile?.id) {
            displayed.current = undefined;
        }
    }, [profile, url, dangerousInnerHTML_WelcomeScreenSanitized]);

    const onOpenChange = (open: boolean) => {
        if (open || !profile) return;
        if (checked || displayed.current?.id === profile.id) {
            dispatch(customizationActions.addHistory.build(profile.id, checked ? undefined : displayed.current.version));
        }
        dispatch(customizationActions.welcomeScreen.build(false));
    };

    return (
        <AlertDialog.Root triggerless isOpen={!!profile || lock.state !== "IDLE"} onOpenChange={onOpenChange}>
            <AlertDialog.Portal className={stylesModals.modal_dialog_overlay}>
                <AlertDialog.Content className={stylesModals.modal_dialog}>
                    <AlertDialog.Title className={stylesModals.modal_dialog_header}>
                        {__("dialog.customization.splashscreen.title")}
                        {profile && <AlertDialog.Action asChild>
                            <button data-css-override="" className={stylesButtons.button_transparency_icon} aria-label={__("accessibility.closeDialog")}>
                                <SVG ariaHidden={true} svg={QuitIcon} />
                            </button>
                        </AlertDialog.Action>}
                    </AlertDialog.Title>
                    <AlertDialog.Description asChild>
                        <div className={stylesModals.modal_dialog_body} style={{ display: "flex", gap: "20px" }} aria-busy={loading}>
                            {dangerousInnerHTML_WelcomeScreenSanitized && image?.href && <img
                                alt={convertMultiLangStringToString(image.title, locale) || ""}
                                style={{ maxWidth: "250px", maxHeight: "500px", objectFit: "contain" }}
                                src={profileAssetUrl(baseUrl, image.href)}
                            />}
                            <div style={{ position: "relative", width: "100%", height: "100%" }}>
                                {!profile || loading ? <>
                                    <Loader />
                                    {!profile && <span>{__("dialog.customization.splashscreen.state", { state: lock.state })}</span>}
                                </> : dangerousInnerHTML_WelcomeScreenSanitized
                                    ? <div dangerouslySetInnerHTML={{ __html: dangerousInnerHTML_WelcomeScreenSanitized }} />
                                    : <p>{__("dialog.customization.splashscreen.fallbackWelcomeScreen")}</p>}
                            </div>
                        </div>
                    </AlertDialog.Description>
                    {profile && <div className={stylesAlertModals.AlertDialogButtonContainer} style={{ justifyContent: "space-between", padding: "10px 20px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                            <input
                                type="checkbox"
                                checked={checked}
                                id="wizardCheckbox"
                                className={stylesGlobal.checkbox_custom_input}
                                onChange={(event) => setChoice({ id: profile.id, checked: event.currentTarget.checked })}
                            />
                            <label htmlFor="wizardCheckbox" className={stylesGlobal.checkbox_custom_label}>
                                <span
                                    tabIndex={0}
                                    role="checkbox"
                                    aria-checked={checked}
                                    aria-label={__("dialog.customization.splashscreen.dontShow")}
                                    onKeyDown={(event) => {
                                        if (event.key === " ") event.preventDefault();
                                    }}
                                    onKeyUp={(event) => {
                                        if (event.key === " ") {
                                            event.preventDefault();
                                            setChoice({ id: profile.id, checked: !checked });
                                        }
                                    }}
                                    className={stylesGlobal.checkbox_custom}
                                    style={{ border: checked ? "2px solid transparent" : "2px solid var(--color-text-primary)", backgroundColor: checked ? "var(--color-brand-primary)" : "transparent" }}>
                                    {checked && <SVG ariaHidden svg={CheckIcon} />}
                                </span>
                                <span aria-hidden>{__("dialog.customization.splashscreen.dontShow")}</span>
                            </label>
                        </div>
                        <AlertDialog.Action asChild>
                            <button className={stylesButtons.button_primary_blue}>{__("dialog.yes")}</button>
                        </AlertDialog.Action>
                    </div>}
                </AlertDialog.Content>
            </AlertDialog.Portal>
        </AlertDialog.Root>
    );
};
