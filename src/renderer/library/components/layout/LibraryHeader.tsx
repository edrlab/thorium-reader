// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { ipcRenderer } from "electron";
import { ToastType } from "readium-desktop/common/models/toast";
import { screenReaderActions, toastActions } from "readium-desktop/common/redux/actions";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import * as stylesHeader from "readium-desktop/renderer/assets/styles/header.scss";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
// import { textualizeKeyboardShortcut } from "readium-desktop/renderer/common/keyboard";

import classNames from "classnames";
import * as React from "react";
import { Link } from "react-router-dom";
import { convertMultiLangStringToString } from "readium-desktop/common/language-string";
import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";
import { selectActiveProfile } from "readium-desktop/common/redux/states/customization";
import * as CatalogsIcon from "readium-desktop/renderer/assets/icons/catalogs-icon.svg";
import * as GlobeIcon from "readium-desktop/renderer/assets/icons/globe-icon.svg";
import * as HomeIcon from "readium-desktop/renderer/assets/icons/home-icon.svg";
import * as InfoIcon from "readium-desktop/renderer/assets/icons/info-icon.svg";
import * as ShelfIcon from "readium-desktop/renderer/assets/icons/shelf-icon.svg";
import SkipLink from "readium-desktop/renderer/common/components/SkipLink";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import {
    buildProfileCatalogRootIdentifier,
    buildProfileRoute,
    getLocalizedProfileScreenLinks,
} from "../../customization/route";
import { buildOpdsBrowserRoute } from "../../opds/route";
import { resolveDisplayType } from "../../routing";
import { Settings } from "../settings/Settings";
// import { WizardModal } from "../Wizard";

export interface NavigationHeader {
    route: string;
    catalogHref?: string;
    label: string;
    matchRoutes: string[];
    exactMatch?: boolean;
    replace?: boolean;
    searchEnable?: boolean;
    styles: string[];
    svg: any;
}

const Header = () => {


    const location = useSelector((state: ILibraryRootState) => state.router.location);
    const history = useSelector((state: ILibraryRootState) => state.history);
    const locale = useSelector((state: ILibraryRootState) => state.i18n.locale);
    const activeProfile = useSelector(selectActiveProfile);
    const customizationManifest = activeProfile?.presentation;
    const savedDisplayTypeSetting = useSelector((state: ILibraryRootState) => state.settings.libraryView?.displayType);
    const [__] = useTranslator();

    const buildNavItem = React.useCallback((item: NavigationHeader, key: string, active: boolean) => {

        if (!location) {
            return (<></>);
        }

        let styleClasses = [];
        if (active) {
            styleClasses.push(stylesHeader.active);
        }
        styleClasses = styleClasses.concat(item.styles);

        const nextLocation = history.reduce(
            (pv, cv) =>
                cv?.pathname.startsWith(item.route)
                    ? {
                        ...location,
                        search: item.searchEnable ? location?.search : "",
                        pathname: item.route,
                    }
                    : pv,
            {
                ...location,
                pathname: item.route,
            },
        );

        return (
            <li className={classNames(...styleClasses, "R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE")} key={key} style={{ height: "auto", flexShrink: 0 }}>
                <Link
                    to={nextLocation}
                    state={{ displayType: resolveDisplayType(nextLocation.state, savedDisplayTypeSetting) }}
                    replace={item.replace ?? true}
                    aria-pressed={active}
                    role={"button"}
                    className={classNames(active ? stylesButtons.button_nav_primary : "", !active ? "R2_CSS_CLASS__FORCE_NO_FOCUS_OUTLINE" : "")}
                    title={item.label}
                    onClick={(e) => {
                        if (e.metaKey || e.altKey || e.shiftKey || e.ctrlKey) {
                            e.preventDefault();
                            e.currentTarget.click();
                        }
                    }}
                    onKeyDown={(e) => {
                        // if (e.code === "Space") {
                        if (e.key === " " || e.altKey || e.ctrlKey) {
                            e.preventDefault(); // prevent scroll
                        }
                    }}
                    onKeyUp={(e) => {
                        // Includes screen reader tests:
                        // if (e.code === "Space") { WORKS
                        // if (e.key === "Space") { DOES NOT WORK
                        // if (e.key === "Enter") { WORKS
                        if (e.key === " ") { // WORKS
                            e.preventDefault();
                            e.currentTarget.click();
                        }
                    }}
                    style={{ height: "auto" }}
                >
                    {typeof item.svg === "string" ? <img alt="" aria-hidden width={"20px"} height={"20px"} src={item.svg}></img> : <SVG ariaHidden svg={item.svg} />}
                    <h3>{item.label}</h3>
                </Link>
            </li>
        );
    }, [history, location, savedDisplayTypeSetting]);

    const headerNav: NavigationHeader[] = [
        {
            route: "/home",
            label: __("header.homeTitle"),
            matchRoutes: ["/", "/home"],
            styles: [],
            svg: HomeIcon,
        },
        {
            route: "/library",
            label: __("header.allBooks"),
            matchRoutes: ["/library"],
            searchEnable: false,
            styles: [],
            svg: ShelfIcon,
        },
        {
            route: "/opds",
            label: __("header.catalogs"),
            matchRoutes: ["/opds"],
            styles: [],
            svg: CatalogsIcon,
        },
        // {
        //     route: "/settings",
        //     label: "settings",
        //     matchRoutes: ["/settings"],
        //     styles: [],
        //     svg: GearIcon,
        // },
    ];

    const customizationEnable = !!customizationManifest;
    const customizationId = customizationManifest?.identifier;
    const logoObj = customizationManifest?.images?.find((ln) => ln?.rel === "logo");
    // Optional logo for the collapsed (50px wide) navigation panel, see header.scss.
    const logoCompactObj = customizationManifest?.images?.find((ln) => ln?.rel === "logo-compact");
    const customizationBaseUrl = customizationEnable ? `${URL_PROTOCOL_THORIUMHTTPS}://${URL_HOST_COMMON}/${URL_PATH_PREFIX_CUSTOMPROFILEZIP}/${encodeURIComponent_RFC3986(Buffer.from(customizationId).toString("base64"))}/` : "";
    const customizationAssetUrl = (href: string) => customizationBaseUrl + encodeURIComponent_RFC3986(Buffer.from(href).toString("base64"));

    const screenZipLinks = React.useMemo(
        () => getLocalizedProfileScreenLinks(customizationManifest, locale),
        [customizationManifest, locale],
    );

    const screenReaderActivate = useSelector((state: ILibraryRootState) => state.screenReader.activate);

    const keyboardShortcuts = useSelector((state: ILibraryRootState) => state.keyboard.shortcuts);

    const dispatch = useDispatch();

    // const keyboardShortcutScreenReader = textualizeKeyboardShortcut(keyboardShortcuts.ToggleScreenReaderOptimize);
    // const keyboardShortcutFocusMain = textualizeKeyboardShortcut(keyboardShortcuts.FocusMain);

    const screenReaderToggle = React.useCallback(() => {
        dispatch(screenReaderActions.save.build(!screenReaderActivate));
        dispatch(toastActions.openRequest.build(ToastType.Success, __("settings.screenReaderActivate.invite") + ` (${!screenReaderActivate ? __("app.session.exit.askBox.button.yes") : __("app.session.exit.askBox.button.no")})`));
    }, [dispatch, __, screenReaderActivate]); // keyboardShortcutScreenReader

    const [isAccessibilitySupportEnabled, setAccessibilitySupportEnabled] = React.useState(false);

    React.useEffect(() => {

        const accessibilitySupportChanged = (_e: Electron.IpcRendererEvent, accessibilitySupportEnabled: boolean) => {
            console.log("LIBRARYHEADER.tsx ipcRenderer.on - accessibility-support-changed-raw: ", accessibilitySupportEnabled);

            if (accessibilitySupportEnabled !== isAccessibilitySupportEnabled) {
                setAccessibilitySupportEnabled(accessibilitySupportEnabled);
            }
        };

        ipcRenderer.on("accessibility-support-changed-raw", accessibilitySupportChanged);

        // note that "@r2-navigator-js/electron/main/browser-window-tracker"
        // uses "accessibility-support-changed" instead of "accessibility-support-query",
        // so there is no duplicate event handler.
        console.log("LIBRARYHEADER.tsx componentDidMount() ipcRenderer.send - accessibility-support-query-raw");
        ipcRenderer.send("accessibility-support-query-raw");

        return () => {
            ipcRenderer.off("accessibility-support-changed-raw", accessibilitySupportChanged);
        };
    }, [isAccessibilitySupportEnabled]);

    const customizationCatalogs = customizationManifest?.links?.filter(({ rel }) => rel === "catalog");
    if (customizationCatalogs?.length) {
        for (const catalog of customizationCatalogs) {
            const hostEncoded = buildProfileCatalogRootIdentifier(catalog.href);
            if (!hostEncoded) {
                continue;
            }
            const label = convertMultiLangStringToString(catalog?.title, locale) || __("header.myCatalogs");
            headerNav.push({
                route: buildOpdsBrowserRoute(hostEncoded, label, catalog.href),
                catalogHref: catalog.href,
                label,
                matchRoutes: ["/opds/" + hostEncoded],
                searchEnable: false,
                styles: [],
                svg: GlobeIcon,
            });
        }
    }

    if (screenZipLinks?.length) {
        for (const screenLink of screenZipLinks) {
            if (!screenLink.href) {
                continue;
            }
            const route = buildProfileRoute(screenLink.href);
            const label = convertMultiLangStringToString(screenLink.title, locale) || __("catalog.customization.fallback.screen");
            headerNav.push({
                route,
                label,
                matchRoutes: [route],
                exactMatch: true,
                replace: false,
                searchEnable: false,
                styles: [],
                svg: InfoIcon,
            });
        }
    }

    const displayScreenReaderInvite = !screenReaderActivate && isAccessibilitySupportEnabled;
    const occurrences = new Map<string, number>();

    return (<>
        {displayScreenReaderInvite ? <SkipLink
            className={stylesHeader.skip_link}
            anchorId="xxx"
            label={__("settings.screenReaderActivate.invite")}
            onClick={screenReaderToggle}
            tooltipkeyboardShortcuts={[keyboardShortcuts.ToggleScreenReaderOptimize]}
            tooltipkeyboardShortcutsNames={[__("settings.keyboard.list.ToggleScreenReaderOptimize.name")]}
            tooltipkeyboardShortcutsDescriptions={[__("settings.keyboard.list.ToggleScreenReaderOptimize.description")]}
        /> : <></>}
        <SkipLink
            className={stylesHeader.skip_link}
            anchorId="main-content"
            label={__("accessibility.skipLink")}
            tooltipkeyboardShortcuts={[keyboardShortcuts.FocusMain]}
            tooltipkeyboardShortcutsNames={[__("settings.keyboard.list.FocusMain.name")]}
            tooltipkeyboardShortcutsDescriptions={[__("settings.keyboard.list.FocusMain.description")]}
        />

        <nav className={stylesHeader.main_navigation_library} role="navigation" aria-label={__("header.home")}>
            {
                customizationEnable ?
                    <div className="logo" style={{ height: "60px", width: "calc(100% - 20px)", margin: " 20px auto 0", display: "flex", justifyContent: "center" }}>
                        { logoObj ?
                            <picture style={{ display: "contents" }}>
                                {/* Same breakpoint as the collapsed navigation panel in header.scss */}
                                { logoCompactObj ? <source media="(width <= 800px)" srcSet={customizationAssetUrl(logoCompactObj.href)} /> : <></> }
                                <img src={customizationAssetUrl(logoObj.href)} alt="" style={{ objectFit: "contain", maxHeight: "100px", maxWidth: "100%", width: "fit-content" }} />
                            </picture>
                            : <></> }
                    </div>
                    : <></>
            }
            <h1 className={customizationEnable ? stylesHeader.appName_profile : stylesHeader.appName} aria-label="Thorium"></h1>
            <ul style={{ paddingTop: "10px", height: customizationEnable ? "calc(100% - 137px)" : "" }}>
                {
                    headerNav.map(
                        (item, _index, array) => {

                            const pathname = location.pathname;
                            // Keep focus on the same destination when profile links move or change labels.
                            const destination = item.catalogHref ?? item.route;
                            const count = occurrences.get(destination) ?? 0;
                            occurrences.set(destination, count + 1);
                            const key = `${count}:${destination}`;

                            let active = item.exactMatch && pathname === item.route;
                            if (item.exactMatch) {
                                return buildNavItem(item, key, active);
                            }
                            const itemsFound = array.filter(({ matchRoutes }) => !!matchRoutes.find((route) => route.split("/")[1] === pathname.split("/")[1]));
                            // console.log("ITEMS FOUND=", itemsFound);
                            if (!itemsFound) {
                                console.error("No Route Found !!!", pathname);
                            } else if (itemsFound.length === 1) {
                                if (itemsFound[0].label === item.label) {
                                    active = true;
                                }
                            } else {
                                const items2Found = array.filter(({ matchRoutes }) => !!matchRoutes.find((route) => route.split("/")[1] === pathname.split("/")[1] && route.split("/")[2] === pathname.split("/")[2]));
                                if (items2Found?.length === 0) {
                                    if (item.matchRoutes.find((route) => route.split("/")[1] === pathname.split("/")[1] && route.split("/")[2] === undefined)) {
                                        active = true;
                                    }
                                } else if (items2Found.length === 1) {
                                    if (items2Found[0].label === item.label) {
                                        active = true;
                                    }
                                } else {
                                    if (items2Found[0].label === item.label) {
                                        active = true;
                                    }
                                }
                            }
                            // console.log("ITEM", item.label, "ACTIVE=", active);
                            return buildNavItem(item, key, active);
                        },
                    )
                }
                <li /* style={{position: "absolute", bottom: "10px" }} */>
                    <Settings />
                </li>
                {/* <WizardModal /> */}
            </ul>
        </nav>
    </>);

};

export default Header;
