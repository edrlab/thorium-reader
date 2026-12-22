// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesPopoverDialog from "readium-desktop/renderer/assets/styles/components/popoverDialog.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import * as stylesInputs from "readium-desktop/renderer/assets/styles/components/inputs.scss";
import classNames from "classnames";
import * as React from "react";

import SVG from "readium-desktop/renderer/common/components/SVG";

import * as BookOpenIcon from "readium-desktop/renderer/assets/icons/bookOpen-icon.svg";
import * as TargetIcon from "readium-desktop/renderer/assets/icons/target-icon.svg";
import { ComboBox, ComboBoxItem } from "readium-desktop/renderer/common/components/ComboBox";

import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { useReaderConfig } from "readium-desktop/renderer/common/hooks/useReaderConfig";
import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";

import { trimNormaliseWhitespaceAndCollapse } from "readium-desktop/common/string";
import { IReaderMenuProps } from "../options-values";
import { getPageNavigationSource } from "./pageNavigation";
import { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";


// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface IBaseProps extends IReaderMenuProps {
    // focusNaviguationMenu: () => void;
    currentLocation: MiniLocatorExtended;
    isDivina: boolean;
    isPdf: boolean;
    isAudiobook: boolean;
    pdfNumberOfPages: number;
    // handleMenuClick: (open: boolean) => void;
}

export const GoToPageSection: React.FC<IBaseProps & { totalPages?: number }> = (props) => {

    const { handleLinkClick, currentLocation, totalPages: totalPagesFromProps, goToLocator } = props;
    const r2Publication = useSelector((state: IReaderRootState) => state.reader.info.r2Publication);
    const dockingMode = useReaderConfig("readerDockingMode");
    const dockedMode = dockingMode !== "full";
    let totalPages = `${totalPagesFromProps}`;
    const goToRef = React.useRef<HTMLInputElement>();

    const [refreshError, setRefreshError] = React.useState(false);
    const [pageError, setPageError] = React.useState(false);

    const [__] = useTranslator();

    React.useEffect(() => {
        if (refreshError) {
            if (pageError) {
                setPageError(false);
            } else {
                setPageError(true);
                setRefreshError(false);
            }
        }

    }, [refreshError, pageError]);

    const source = getPageNavigationSource(r2Publication, props);
    if (!source) {
        return <></>;
    }

    const currentHref = currentLocation?.locator?.href;
    let currentPage: string | undefined;
    let options: { id: number; name: string; href: string }[];
    if (source === "pageList") {
        options = r2Publication.PageList
            .filter(page => page.Title?.trim() && page.Href)
            .map((page, index) => ({ id: index + 1, name: trimNormaliseWhitespaceAndCollapse(page.Title), href: page.Href }));
        currentPage = currentLocation?.epubPage?.trim() ||
            (currentLocation?.epubPageID && options.find(page => page.href.endsWith(`#${currentLocation.epubPageID}`))?.name);
        if (r2Publication.Metadata?.Rendition?.Layout === "fixed") {
            currentPage ||= options.find(page => page.href === currentHref)?.name;
            totalPages = options.length.toString();
        }
    } else if (source === "spine") {
        options = r2Publication.Spine.map((page, index) => ({
            id: index + 1, name: String(index + 1), href: page.Href,
        })).filter(page => !!page.href);
        currentPage = options.find(page => page.href === currentHref?.split("#")[0])?.name;
        totalPages = r2Publication.Spine.length.toString();
    } else {
        options = Array.from({ length: r2Publication.Metadata?.NumberOfPages || 1 }, (_v, index) => ({
            id: index + 1, name: String(index + 1), href: String(index + 1),
        }));
        currentPage = currentHref;
    }
    const defaultKey = source === "pdf" ? undefined : options.find(option => option.name === currentPage)?.id;

    const handleSubmitPage = (closeNavPanel: boolean) => {
        if (!goToRef.current?.value) {
            return;
        }
        const label = trimNormaliseWhitespaceAndCollapse(goToRef.current.value);
        const target = options.find(option => option.name === label);
        if (!target) {
            setRefreshError(true);
            return;
        }
        setPageError(false);
        if (source === "pdf") {
            goToLocator({ href: target.href, locations: { progression: 1 } }, closeNavPanel);
        } else {
            handleLinkClick(undefined, target.href, closeNavPanel);
        }
    };


    return < div className={stylesPopoverDialog.goToPage} >
        {/* <p>{__("reader.navigation.goToTitle")}</p> */}

        {
            currentPage ? <label className={stylesPopoverDialog.currentPage}
                id="reader-menu-tab-gotopage-label"
                htmlFor="reader-menu-tab-gotopage-input">
                <SVG ariaHidden svg={BookOpenIcon} />
                {
                    currentPage ?
                        (parseInt(totalPages, 10)
                            ? __("reader.navigation.currentPageTotal", { current: `${currentPage}`, total: `${totalPages}` })
                            : __("reader.navigation.currentPage", { current: `${currentPage}` })) :
                        ""
                }
            </label> : <></>}
        <form id="reader-menu-tab-gotopage-form" onSubmit={(e) => {
            e.preventDefault();
            handleSubmitPage(!dockedMode);
        }}>

            <div className={classNames(stylesInputs.form_group, stylesPopoverDialog.gotopage_combobox)} style={{ width: "80%" }}>
                {/* <label style={{position: "absolute"}}> {__("reader.navigation.goToPlaceHolder")}</label> */}
                <ComboBox
                    inputId="reader-menu-tab-gotopage-input"
                    label={__("reader.navigation.goToPlaceHolder")}
                    defaultItems={options}
                    defaultSelectedKey={defaultKey}
                    refInputEl={goToRef}
                    allowsCustomValue
                    onSelectionChange={() => setPageError(false)}
                >
                    {item => <ComboBoxItem textValue={item.name}>{item.name}</ComboBoxItem>}
                </ComboBox>
            </div>
            <button type="submit" className={stylesButtons.button_primary_blue}
                onClick={(e) => {
                    e.preventDefault();
                    handleSubmitPage(!dockedMode && !(e.shiftKey && e.altKey));
                }}
            >
                <SVG ariaHidden svg={TargetIcon} />
                {__("reader.navigation.goTo")}
            </button>
        </form>

        {pageError &&
            <p
                className={stylesPopoverDialog.goToErrorMessage}
                aria-live="assertive"
                aria-relevant="all"
                role="alert"
            >
                {__("reader.navigation.goToError")}
            </p>
        }

    </div>;
};
