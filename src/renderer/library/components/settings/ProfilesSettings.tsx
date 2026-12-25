// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesDropDown from "readium-desktop/renderer/assets/styles/components/dropdown.scss";
import * as stylesPopoverDialog from "readium-desktop/renderer/assets/styles/components/popoverDialog.scss";
import * as stylesSettings from "readium-desktop/renderer/assets/styles/components/settings.scss";
import { langStringIsRTL } from "@r2-shared-js/_utils/language-string";
import * as React from "react";
import { OVERLAY_Z_INDEX, PopoverArrow } from "readium-desktop/renderer/common/components/overlayHelpers";
import { FocusScope } from "react-aria";
import { DialogTrigger, Pressable, Popover, Dialog as PopoverDialog, Button } from "react-aria-components";
import SVG from "readium-desktop/renderer/common/components/SVG";
import classNames from "classnames";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { customizationActions } from "readium-desktop/common/redux/actions";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import { canCheckProfileUpdate, type TProfileUpdateOutcome } from "readium-desktop/common/redux/states/customization";
import * as InfoIcon from "readium-desktop/renderer/assets/icons/info-icon.svg";
import { convertMultiLangStringToString } from "readium-desktop/common/language-string";
import moment from "moment";
import * as ThoriumIcon from "readium-desktop/renderer/assets/icons/thorium.svg";
import * as DeleteIcon from "readium-desktop/renderer/assets/icons/trash-icon.svg";
import { ProfileLogo } from "../customization/ProfileLogo";

const Profiles = () => {

    const { provision, activate: { id: profileActivatedId }, lock, updates = [] } = useSelector((s: ICommonRootState) => s.customization);
    const selectedProfile = provision.find(({ id }) => id && id === profileActivatedId);
    const dispatch = useDispatch();
    const [__] = useTranslator();
    const locale = useSelector((state: ICommonRootState) => state.i18n.locale);
    const isRTL = langStringIsRTL(locale);
    const groupId = React.useId();
    const focusedCheck = React.useRef<{ button: HTMLButtonElement; title: HTMLElement }>(undefined);
    React.useLayoutEffect(() => {
        // A newly installed revision may remove its own update button.
        const focus = focusedCheck.current;
        if (!focus || focus.button.isConnected) return;
        focusedCheck.current = undefined;
        if (focus.title.isConnected && document.activeElement === document.body) focus.title.focus();
    }, [provision]);
    const dateFormat = React.useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }), [locale]);
    const results: Record<TProfileUpdateOutcome, string | undefined> = {
        updated: __("settings.profiles.update.updated"),
        unchanged: __("settings.profiles.update.unchanged"),
        older: __("settings.profiles.update.older"),
        conflict: __("message.notifications.profileVersionConflict"),
        invalid: __("settings.profiles.update.invalid"),
        unavailable: __("settings.profiles.update.unavailable"),
        timeout: __("settings.profiles.update.timeout"),
        superseded: undefined,
    };

    return (
        <>
            <div className={stylesSettings.session_text}>
                <SVG ariaHidden svg={InfoIcon} />
                <p dir={isRTL ? "rtl" : "ltr"}>{__("settings.profiles.info")}</p>
            </div>
            <div
                className={stylesSettings.profile_selection_form}
                role="radiogroup"
                aria-label={__("settings.tabs.profiles")}
            >
                {
                    provision.map((profile, index) => {
                        const profileTitle = convertMultiLangStringToString(profile.title, locale) || __("catalog.customization.fallback.title");
                        const profileDescription = convertMultiLangStringToString(profile.description, locale) || __("catalog.customization.fallback.description");
                        const rowId = `${groupId}-${index}`;
                        const update = updates.find(({ id, revision }) => id === profile.id && revision === profile.revision);
                        const checking = update?.status === "checking";
                        const message = checking ? __("settings.profiles.update.checking") : update?.outcome && results[update.outcome];
                        const retry = update?.outcome === "unavailable" || update?.outcome === "timeout";

                        return (
                            <div
                                key={profile.id}
                                className={classNames(stylesSettings.profile_selection_input, selectedProfile?.id === profile.id ? stylesSettings.profile_selection_input_checked : "")}
                            >
                                <input
                                    type="radio"
                                    id={rowId}
                                    value={profile.fileName}
                                    name={groupId}
                                    checked={selectedProfile?.id === profile.id}
                                    disabled={lock.state !== "IDLE"}
                                    onChange={() => dispatch(customizationActions.requestActivation.build(profile.id))}
                                    aria-labelledby={`${rowId}-title`}
                                    aria-describedby={`${rowId}-description`}
                                />
                                <label htmlFor={rowId} className={stylesSettings.profile_selection_label}>
                                    { profile.logoUrl && <ProfileLogo profile={profile} /> }
                                    <span className={stylesSettings.profile_selection_description}>
                                        <strong id={`${rowId}-title`} tabIndex={-1}>{profileTitle}</strong>
                                        <span id={`${rowId}-description`}>{profileDescription}</span>
                                        <span style={{ fontSize: "12px" }}>{__("settings.profiles.version", { version: moment(profile.version).toISOString() })}</span>
                                    </span>
                                </label>
                                <div
                                    className={stylesSettings.profile_selection_status}
                                    id={`${rowId}-status`}
                                    role="status"
                                    aria-atomic="true"
                                    aria-labelledby={`${rowId}-title`}
                                >
                                    {message && <p>{message}</p>}
                                    {update?.lastChecked !== undefined &&
                                        <p>{__("settings.profiles.update.lastChecked", { date: dateFormat.format(update.lastChecked) })}</p>}
                                    {update?.nextRetry !== undefined &&
                                        <p>{__("settings.profiles.update.nextRetry", { date: dateFormat.format(update.nextRetry) })}</p>}
                                </div>
                                <div className={stylesSettings.profile_selection_actions}>
                                    {canCheckProfileUpdate(profile) && (
                                        <button
                                            type="button"
                                            aria-labelledby={`${rowId}-check ${rowId}-title`}
                                            aria-describedby={`${rowId}-status`}
                                            aria-disabled={checking}
                                            onFocus={(event) => {
                                                focusedCheck.current = { button: event.currentTarget, title: document.getElementById(`${rowId}-title`) };
                                            }}
                                            onBlur={() => { focusedCheck.current = undefined; }}
                                            onClick={() => {
                                                if (!checking) dispatch(customizationActions.checkUpdate.build(profile.id, profile.revision));
                                            }}
                                        >
                                            <span id={`${rowId}-check`}>{retry ? __("settings.profiles.update.retry") : __("settings.profiles.update.check")}</span>
                                        </button>
                                    )}
                                    <DialogTrigger key={`${profile.fileName}:${profile.revision}`}>
                                        <Pressable>
                                            <button type="button" className={stylesSettings.delete_profile_button} title={__("catalog.delete")}
                                                aria-label={`${__("catalog.delete")} (${profileTitle})`}>
                                                <SVG ariaHidden={true} svg={DeleteIcon} />
                                            </button>
                                        </Pressable>
                                        <Popover
                                            placement="bottom"
                                            offset={5}
                                            crossOffset={-10}
                                            className={stylesPopoverDialog.delete_item}
                                            style={{ zIndex: OVERLAY_Z_INDEX }}
                                        >
                                            <PopoverDialog aria-label={`${__("catalog.delete")} (${profileTitle})`}>
                                                <FocusScope autoFocus>
                                                    <Button
                                                        slot="close"
                                                        dir={isRTL ? "rtl" : "ltr"}
                                                        onPress={() => {
                                                            dispatch(customizationActions.deleteProfile.build(profile));
                                                        }}
                                                        render={(buttonProps) => <button {...buttonProps} title={__("catalog.delete")} />}
                                                    >
                                                        <SVG ariaHidden={true} svg={DeleteIcon} />
                                                        {__("reader.marks.delete")}
                                                    </Button>
                                                    <PopoverArrow className={stylesDropDown.PopoverArrow} aria-hidden />
                                                </FocusScope>
                                            </PopoverDialog>
                                        </Popover>
                                    </DialogTrigger>
                                </div>
                            </div>
                        );
                    })
                }

                <div
                    key={"customization-thorium_vanilla"}
                    className={classNames(stylesSettings.profile_selection_input,  selectedProfile?.id ? "" : stylesSettings.profile_selection_input_checked)}
                >
                    <input
                        type="radio"
                        id={`${groupId}-vanilla`}
                        value={__("settings.profiles.thorium.title")}
                        name={groupId}
                        checked={!selectedProfile}
                        disabled={lock.state !== "IDLE"}
                        onChange={() => dispatch(customizationActions.requestActivation.build(""))}
                        aria-labelledby={`${groupId}-vanilla-title`}
                        aria-describedby={`${groupId}-vanilla-description`}
                    />
                    <label htmlFor={`${groupId}-vanilla`} className={stylesSettings.profile_selection_label}>
                        <SVG ariaHidden svg={ThoriumIcon} />
                        <span className={stylesSettings.profile_selection_description} dir={isRTL ? "rtl" : "ltr"}>
                            <strong id={`${groupId}-vanilla-title`}>{__("settings.profiles.thorium.title")}</strong>
                            <span id={`${groupId}-vanilla-description`}>{__("settings.profiles.thorium.description")}</span>
                        </span>
                    </label>
                </div>
            </div>
        </>
    );
};

export default Profiles;
