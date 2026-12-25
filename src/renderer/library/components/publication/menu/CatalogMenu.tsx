// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==


import * as React from "react";
import * as stylesDropDown from "readium-desktop/renderer/assets/styles/components/dropdown.scss";
import { PublicationView, canOpenPublication } from "readium-desktop/common/views/publication";
import PublicationExportButton from "./PublicationExportButton";
import DeletePublicationConfirm from "../../dialog/DeletePublicationConfirm";
import { PublicationInfoLibWithRAC, PublicationInfoLibWithRACContent, PublicationInfoLibWithRACTrigger } from "../../dialog/publicationInfos/PublicationInfo";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import SVG from "readium-desktop/renderer/common/components/SVG";
import * as SaveIcon from "readium-desktop/renderer/assets/icons/export-icon.svg";
import * as InfoIcon from "readium-desktop/renderer/assets/icons/info-icon.svg";
import * as TrashIcon from "readium-desktop/renderer/assets/icons/trash-icon.svg";
import * as DoubleCheckIcon from "readium-desktop/renderer/assets/icons/doubleCheck-icon.svg";
import * as ImportIcon from "readium-desktop/renderer/assets/icons/import.svg";
import { publicationActions } from "readium-desktop/common/redux/actions";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { apiDispatch } from "readium-desktop/renderer/common/redux/api/api";
import { ImportAnnotationsDialog } from "../../../../common/components/ImportAnnotationsDialog";
import { exportAnnotationSet } from "readium-desktop/renderer/common/redux/sagas/readiumAnnotation/export";
import { URL_PROTOCOL_THORIUMHTTPS, URL_HOST_COMMON, URL_PATH_PREFIX_PUBNOTES } from "readium-desktop/common/streamerProtocol";
import debounce from "debounce";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";
import { convertMultiLangStringToString } from "readium-desktop/common/language-string";
import { getSaga } from "readium-desktop/renderer/library/createStore";
import { INoteState } from "readium-desktop/common/redux/states/renderer/note";
import { StatusEnum } from "@r2-lcp-js/parser/epub/lsd";

function useShiftKey(menuButtonRef: React.RefObject<HTMLButtonElement>) {
  const [isShiftPressed, setIsShiftPressed] = React.useState(false);

  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      // A nested modal leaves the menu mounted but inert. Do not resize that background popover.
      if (e.key === "Shift" && menuButtonRef.current && !menuButtonRef.current.closest("[inert]")) {
        setIsShiftPressed(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "Shift") {
        setIsShiftPressed(false);
      }
    };
    const blur = () => setIsShiftPressed(false);

    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);

    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [menuButtonRef]);

  return isShiftPressed;
}

const CatalogMenu: React.FC<{ publicationView: PublicationView }> = (props) => {
    const [__] = useTranslator();
    const dispatch = useDispatch();
    const locale = useSelector((state: ILibraryRootState) => state.i18n.locale);
    const menuButtonRef = React.useRef<HTMLButtonElement>(null);
    const isShiftKeyPressed = useShiftKey(menuButtonRef);

    React.useEffect(() => {
        const main = document.querySelector("main");
        if (!main) return undefined;
        const selector = "button." + stylesDropDown.dropdown_trigger;
        const menus = Array.from(main.querySelectorAll<HTMLButtonElement>(selector));
        const index = menus.findIndex((menu) => menu.getAttribute("aria-expanded") === "true");
        if (index < 0) return undefined;
        return () => {
            // After deletion the popover has no trigger to restore focus to.
            if (menus[index].isConnected) return;
            requestAnimationFrame(() => {
                if (!main.isConnected || document.activeElement !== document.body) return;
                const remaining = main.querySelectorAll<HTMLButtonElement>(selector);
                const target = remaining[Math.min(index, remaining.length - 1)] ??
                    main.querySelector<HTMLButtonElement>("[data-import-publication]");
                target?.focus();
            });
        };
    }, []);

    const canOpen = canOpenPublication(props.publicationView);

    const isLicensed = props.publicationView.lcp !== null && props.publicationView.lcp !== undefined;
    const licenseStatus = props.publicationView.lcp?.lsd?.lsdStatus?.status;
    const isLicenseReadyOrActive = isLicensed ?
        licenseStatus === StatusEnum.Ready || licenseStatus === StatusEnum.Active :
        false;

    const noteExport = <button
        className="R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE"
        onClick={debounce(() => {

            fetch(`${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_PUBNOTES}/${props.publicationView.identifier}`).then((res) => {
                res.json().then((json) => {
                    const notes: INoteState[] = json;

                    const textObj = props.publicationView.publicationTitle;
                    const pubLangs = props.publicationView.languages;
                    const pubLang = pubLangs ? pubLangs[0] : undefined; // TODO: OPF xml:lang on title meta is actually the lang, not the declared pub lang(s)!
                    const textObj_ = pubLang && typeof textObj === "string" ? { [pubLang]: textObj } : textObj;
                    const annoSetTitle = convertMultiLangStringToString(textObj_, locale) || "thorium-notes";

                    // let label = title.slice(0, 200);
                    // label = label.trim();
                    // label = label.replace(/[^a-z0-9_-]/gi, "_");
                    // label = label.replace(/^_+|_+$/g, ""); // leading and trailing underscore
                    // label = label.replace(/^\./, ""); // remove dot start
                    // label = label.toLowerCase();

                    // Be careful Selector can be not settled on th3.0 / th3.1 publication, you need to open it first to generate selectors for each notes
                    // TODO: add a dialog to warm user on incorrect notes

                    getSaga().run(exportAnnotationSet, notes, props.publicationView, annoSetTitle, "annotation").toPromise().then((_v) => { /* noop */ }).catch((_err) => { /* debug(err); */ });;
                }).catch((err) => { console.error("EXPORT NOTES (json):", err); });
            }).catch((err) => { console.error("EXPORT NOTES (fetch):", err); });

        }, 1000, { immediate: true })}
    >
        <SVG ariaHidden svg={SaveIcon} />
        {__("catalog.exportAnnotation")}
    </button >;

    const openFolder = <>
        <div style={{ borderBottom: "1px solid var(--color-brand-primary)" }}></div>
        <button
            className="R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE"
            onClick={debounce(() => {
                dispatch(publicationActions.openFolder.build(props.publicationView.identifier));
            }, 1000, { immediate: true })}
        >{__("catalog.openFolder")}</button >
    </>;

    return (
        <>
        { !canOpen ?
            <>
                <DeletePublicationConfirm
                    trigger={(
                        <button
                            ref={menuButtonRef}
                            className="R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE"
                        >
                            <SVG ariaHidden svg={TrashIcon} />
                            <p>{__("catalog.delete")}</p>
                        </button>
                    )}
                    publicationView={props.publicationView}
                />
                <div style={{ borderBottom: "1px solid var(--color-brand-primary)" }}></div>
                <PublicationExportButton
                    publicationView={props.publicationView}
                />
                <div style={{ borderBottom: "1px solid var(--color-brand-primary)" }}></div>
                {noteExport}
                {isShiftKeyPressed ? openFolder : <></>}
            </>
        :
        <>
            <PublicationInfoLibWithRAC
                publicationView={props.publicationView}
            >
                <PublicationInfoLibWithRACTrigger asChild>
                    <button
                        ref={menuButtonRef}
                        className="R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE"
                    >
                        <SVG ariaHidden svg={InfoIcon} />
                        <p>{__("catalog.bookInfo")}</p>
                    </button>
                </PublicationInfoLibWithRACTrigger>
                <PublicationInfoLibWithRACContent
                />
            </PublicationInfoLibWithRAC>
            <div style={{ borderBottom: "1px solid var(--color-brand-primary)" }}></div>
            {props.publicationView.lastReadTimeStamp ?
                <button
                    className="R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE"
                    onClick={() => {
                        const pubId = props.publicationView.identifier;
                        dispatch(publicationActions.readingFinished.build(pubId));

                        // just to refresh allPublicationPage.tsx
                        apiDispatch(dispatch)()("publication/findAllRefresh")();
                    }}>
                    <SVG ariaHidden svg={DoubleCheckIcon} />
                    {__("publication.markAsRead")}
                </button>
                : <></>
            }
            <div style={{ borderBottom: "1px solid var(--color-brand-primary)" }}></div>
            <DeletePublicationConfirm
                trigger={(
                    <button
                        className="R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE"
                    >
                        <SVG ariaHidden svg={TrashIcon} />
                        <p>{__("catalog.delete")}</p>
                    </button>
                )}
                publicationView={props.publicationView}
            />
            <div style={{ borderBottom: "1px solid var(--color-brand-primary)" }}></div>
            <PublicationExportButton
                publicationView={props.publicationView}
            />
            {!isLicensed || isLicenseReadyOrActive ?
                <>
                    <div style={{ borderBottom: "1px solid var(--color-brand-primary)" }}></div>
                    <ImportAnnotationsDialog winId={undefined} publicationView={props.publicationView}>
                        <button
                            className="R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE"
                        >
                            <SVG ariaHidden svg={ImportIcon} />
                            {__("catalog.importAnnotation")}
                        </button>
                    </ImportAnnotationsDialog>
                </>
                : <></>}
            <div style={{ borderBottom: "1px solid var(--color-brand-primary)" }}></div>
            {noteExport}
            {isShiftKeyPressed ? openFolder : <></>}
        </>
        }
        </>
    );
};

export default (CatalogMenu);
