// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesHeader from "readium-desktop/renderer/assets/styles/header.scss";
import { Location as HistoryLocation } from "history";
import * as React from "react";
import { OpdsFeedAddFormDialog } from "../dialog/OpdsFeedAddForm";
import { ApiappAddFormDialog } from "../dialog/ApiappAddForm";
import { RegistryAddFormDialog } from "../dialog/RegistryAddForm";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { resolveDisplayType } from "../../routing";
import { Link } from "react-router-dom";
// import * as CatalogsIcon from "readium-desktop/renderer/assets/icons/catalogs-icon.svg";
import * as EyeGlassesIcon from "readium-desktop/renderer/assets/icons/eyeglasses-icon.svg";
import { NavigationHeader } from "../layout/LibraryHeader";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { IOpdsFeedView } from "readium-desktop/common/views/opds";

interface IProps {
    feedsResult: IOpdsFeedView[] | undefined;
}

const OpdsAddForm: React.FC<IProps> = ({feedsResult}) => {
    const historyState = useSelector((state: ILibraryRootState) => state.history);
    const location = useSelector((state: ILibraryRootState) => state.router.location);
    const savedDisplayType = useSelector((state: ILibraryRootState) => state.settings.libraryView?.displayType);
    const [__] = useTranslator();

    const item: NavigationHeader =   {
        route: "/opds",
        label: __("opds.resumeBrowsing"),
        matchRoutes: ["/opds"],
        styles: [],
        svg: EyeGlassesIcon,
    };

    let nextLocation: HistoryLocation | undefined;
    if (feedsResult && feedsResult.length > 0) {
    for (let i = historyState.length - 1; i >= 0; i--) {
        const cv = historyState[i];

        if (cv?.pathname.startsWith(item.route) && cv.pathname !== location.pathname) {
            
            const isPresentInFeeds = feedsResult.some(feed => 
                cv.pathname.includes(encodeURIComponent(feed.url)) || 
                cv.pathname.includes(feed.identifier),
            );

            if (isPresentInFeeds) {
                nextLocation = {
                    ...cv,
                    search: item.searchEnable ? cv.search : "",
                };
                break;
            }
        }
    }
    }

    // let showResumeBrowsingButton: boolean = false;

    // const nextLocation = historyState.reduceRight(
    //     (pv, cv) => {
    //         if (pv !== null) {
    //             return pv;
    //         }

    //         if (cv?.pathname.startsWith(item.route) && cv.pathname !== location.pathname) {
    //             showResumeBrowsingButton = true;
    //             return {
    //                 ...cv,
    //                 search: item.searchEnable ? cv.search : "",
    //             };
    //         }

    //         return pv;
    //     },
    //     null,
    // ) || {
    //     ...location,
    //     pathname: item.route,
    // };

    return (
        <section style={{display: "flex", gap: "10px", alignItems: "end", width: "100%", minHeight: "53px", justifyContent: nextLocation ? "space-between" : "end", margin: "0"}}
        className={stylesHeader.nav_secondary}>
            {
            nextLocation ?
            <Link
                to={nextLocation}
                state={{ displayType: resolveDisplayType(nextLocation.state, savedDisplayType) }}
                replace={true}
                role={"button"}
                className={stylesButtons.button_nav_primary}
                title={item.label}
                onClick={(e) => {
                    if (e.altKey || e.shiftKey || e.ctrlKey) {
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
            >
                { /* typeof item.svg === "string" ? <img width={"20px"} height={"20px"} src={item.svg}></img> : <SVG ariaHidden svg={item.svg} /> */ }
                <SVG ariaHidden svg={item.svg} />
                <span>{item.label}</span>
            </Link>
            : <></>
            }
            <div style={{display: "flex", alignItems: "center", gap: "10px"}}>
                <OpdsFeedAddFormDialog/>
                {__TH__SEARCH_CATALOGS_ENABLED__ && <RegistryAddFormDialog/>}
                <ApiappAddFormDialog/>
            </div>
        </section>
    );

};

export default OpdsAddForm;
