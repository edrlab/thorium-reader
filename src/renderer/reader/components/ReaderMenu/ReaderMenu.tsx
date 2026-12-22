// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesReader from "readium-desktop/renderer/assets/styles/reader-app.scss";
import * as stylesPopoverDialog from "readium-desktop/renderer/assets/styles/components/popoverDialog.scss";
import * as stylesSettings from "readium-desktop/renderer/assets/styles/components/settings.scss";
import * as stylesAnnotations from "readium-desktop/renderer/assets/styles/components/annotations.scss";
import * as stylesBookmarks from "readium-desktop/renderer/assets/styles/components/bookmarks.scss";
import classNames from "classnames";
import * as React from "react";
import { langStringIsRTL } from "@r2-shared-js/_utils/language-string";
import SVG from "readium-desktop/renderer/common/components/SVG";

import * as BookmarkIcon from "readium-desktop/renderer/assets/icons/bookmarkMultiple-icon.svg";
import * as TocIcon from "readium-desktop/renderer/assets/icons/toc-icon.svg";
import * as LandmarkIcon from "readium-desktop/renderer/assets/icons/landmark-icon.svg";
import * as TargetIcon from "readium-desktop/renderer/assets/icons/target-icon.svg";
import * as SearchIcon from "readium-desktop/renderer/assets/icons/search-icon.svg";
import * as AnnotationIcon from "readium-desktop/renderer/assets/icons/annotations-icon.svg";

import { Tab, TabList, TabPanelOrRegion, TabPanelsOrFragment, Tabs } from "readium-desktop/renderer/common/components/TabsComponent";
import { type Selection, VisuallyHidden } from "react-aria-components";
import * as Dialog from "readium-desktop/renderer/common/components/Dialog";

import { MiniLocatorExtended } from "readium-desktop/common/redux/states/locatorInitialState";
import { tryDecodeURIComponent } from "readium-desktop/common/utils/uri";
import { Link } from "@r2-shared-js/models/publication-link";
import { ILink, TToc } from "../../pdf/common/pdfReader.type";
import { IReaderMenuProps } from "../options-values";
import ReaderMenuSearch from "../ReaderMenuSearch";

import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import { Publication as R2Publication } from "@r2-shared-js/models/publication";
import { useTranslator } from "readium-desktop/renderer/common/hooks/useTranslator";
import { useDispatch } from "readium-desktop/renderer/common/hooks/useDispatch";
import { Locator as R2Locator } from "@r2-shared-js/models/locator";
import { readerActions } from "readium-desktop/common/redux/actions";
import { readerLocalActionLocatorHrefChanged } from "../../redux/actions";
import { useReaderConfig, useSaveReaderConfig } from "readium-desktop/renderer/common/hooks/useReaderConfig";
import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";

import { AnnotationList } from "./AnnotationList";
import { BookmarkList } from "./BookmarkList";
import { GoToPageSection } from "./GoToPageSection";
import { getPageNavigationSource } from "./pageNavigation";
import { createOrGetPdfEventBus } from "../../pdf/driver";
import { ModalControlButtons } from "readium-desktop/renderer/reader/components/ModalControlButtons";
import { DockedHeader } from "readium-desktop/renderer/reader/components/DockedHeader";

// console.log(window);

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

// TODO: in EPUB3 the NavDoc is XHTML with its own "dir" and "lang" markup,
// but this information is lost when converting to ReadiumWebPubManifest
// (e.g. TOC is hierarchical list of "link" objects with "title" property for textual label,
// LANDMARKS is a list of the same link objects, etc.)
// For example, there is a test Arabic EPUB that has non-RTL French labels in the TOC,
// which are incorrectly displayed as RTL because of this isRTL() logic:
const isRTLFunction = (r2Publication: R2Publication) => (_link: ILink | undefined): [rtl: boolean, lang: string] => {
    // link.Dir??
    // link.Lang??
    // RWPM does not indicate this, so we fallback to publication-wide dir/lang metadata

    const lang = r2Publication?.Metadata?.Language ?
        (Array.isArray(r2Publication.Metadata.Language) ?
            r2Publication.Metadata.Language :
            [r2Publication.Metadata.Language]) :
        [] as string[];
    let isRTL = [false, lang[0] || ""] as [rtl: boolean, lang: string];
    if (r2Publication?.Metadata?.Direction === "rtl") {
        isRTL = lang.reduce<[rtl: boolean, lang: string]>((pv, cv) => {
            const rtlExcludingJapanese = typeof cv === "string" ?
                [langStringIsRTL(cv), cv] as [rtl: boolean, lang: string] :
                [false, ""] as [rtl: boolean, lang: string];
            if (pv[0]) {
                return pv;
            }
            if (rtlExcludingJapanese[0]) {
                return rtlExcludingJapanese;
            }
            return [false, ""] as [rtl: boolean, lang: string];
        }, [false, ""] as [rtl: boolean, lang: string]);
    }
    return isRTL;
};

interface IReaderLinkTreeProps {
    currentLocation?: MiniLocatorExtended;
    isRTLfn: (_link: ILink) => [rtl: boolean, lang: string];
    handleLinkClick: IBaseProps["handleLinkClick"];
    dockedMode: boolean;
    label: string;
    links: TToc;
    landmarks?: boolean;
}

function currentTocLink(links: TToc, location: MiniLocatorExtended | undefined): ILink | undefined {
    const [href, fragment] = (location?.locator?.href || "").split("#");
    if (!href) {
        return undefined;
    }
    const targets = new Map<string, ILink>();
    function visit(items: TToc) {
        for (const item of items) {
            if (item.Href?.trim()) {
                const [path, id = ""] = item.Href.trim().split("#");
                if (path === href) {
                    const key = tryDecodeURIComponent(id);
                    if (!targets.has(key)) {
                        targets.set(key, item);
                    }
                }
            }
            if (item.Children) {
                visit(item.Children);
            }
        }
    }
    visit(links);
    const exact = fragment && targets.get(tryDecodeURIComponent(fragment));
    if (exact) {
        return exact;
    }
    // The navigator sends preceding headings in nearest-first order.
    for (const heading of location.headings || []) {
        if (heading.id && targets.has(heading.id)) {
            return targets.get(heading.id);
        }
    }
    return targets.get("") ?? targets.values().next().value;
}

function ReaderLinkTree({ currentLocation, isRTLfn, handleLinkClick, dockedMode, label, links, landmarks }: IReaderLinkTreeProps) {
    const current = currentTocLink(links, currentLocation);
    const linkRef = React.useRef<HTMLAnchorElement>();
    React.useEffect(() => {
        linkRef.current?.scrollIntoView({ behavior: "instant", block: "nearest", inline: "nearest" });
    }, [current]);

    const [rtl, lang] = isRTLfn(undefined);
    const chapter = current?.Href.split("#")[0];
    const renderList = (items: TToc, level: number): JSX.Element => (
        <ul dir={rtl ? "rtl" : "ltr"} lang={lang || undefined}
            aria-label={level === 1 ? label : undefined}
            className={classNames(stylesPopoverDialog.chapters_content, !landmarks && stylesPopoverDialog.toc_container)}>
            {items.map((link, index) => {
                const href = link.Href?.trim();
                const children = !!link.Children?.length;
                const currentLink = link === current;
                const title = link.Title || `#${level}-${index + 1} ${href || ""}`;
                const [linkRtl, linkLang] = isRTLfn(link);
                const className = classNames(children ? stylesReader.subheading : stylesReader.line,
                    !children && stylesReader.active, !href && stylesReader.inert, linkRtl && stylesReader.rtlDir);
                const content = href ? (
                    <a role="link" tabIndex={0} data-href={href} className={className}
                        ref={currentLink ? linkRef : undefined} id={currentLink ? "headingFocus" : undefined}
                        aria-current={currentLink ? "location" : undefined}
                        style={currentLink ?
                            { backgroundColor: "var(--color-gray-50)", borderLeft: "2px solid var(--color-brand-primary)" } :
                            chapter && href.split("#")[0] === chapter ? { border: "1px dashed silver" } : undefined}
                        onClick={e => handleLinkClick(e, href, !dockedMode && !(e.shiftKey && e.altKey))}
                        onDoubleClick={e => handleLinkClick(e, href, false)}
                        onKeyUp={e => {
                            if (e.key === "Enter") {
                                handleLinkClick(e, href, !dockedMode && !(e.shiftKey && e.altKey));
                            }
                        }}
                    >
                        <span dir={linkRtl ? "rtl" : "ltr"} lang={linkLang || undefined}>{title}</span>
                    </a>
                ) : <span className={className}>{title}</span>;
                return (
                    <li key={index}>
                        {landmarks ? content : <div role="heading" aria-level={level + 2}>{content}</div>}
                        {children && renderList(link.Children, level + 1)}
                    </li>
                );
            })}
        </ul>
    );
    return renderList(links, 1);
}

// const HardWrapComment: React.FC<{ comment: string | undefined }> = (props) => {
//     const { comment } = props;
//     if (!comment) {
//         return (
//             <p> </p>
//         );
//     }
//     const splittedComment = comment.split("\n");

//     const strListComponent = [];
//     let n = 0;
//     for (const strline of splittedComment) {
//         strListComponent.push(<span key={++n}>{strline}</span>);
//         strListComponent.push(<br key={++n} />);
//     }

//     return (
//         <p>
//             {
//                 strListComponent
//             }
//         </p>
//     );
// };

export const computeProgression = (spineItemLinks: Link[], locator: {
    href: R2Locator["href"];
    locations?: Pick<NonNullable<R2Locator["locations"]>, "progression">;
}) => {

    let percent = 100;
    if (spineItemLinks.length && locator.href) {
        const index = spineItemLinks.findIndex((item) => item.Href === locator.href);
        if (index >= 0) {
            if (typeof locator.locations?.progression === "number") {
                percent = 100 * ((index + locator.locations.progression) / spineItemLinks.length);
            } else {
                percent = 100 * (index / spineItemLinks.length);
            }
            percent = Math.round(percent * 100) / 100;
        }
    }

    return percent;
};

const selectionIsSet = (a: Selection): a is Set<string> => typeof a === "object";
const MAX_MATCHES_PER_PAGE = 5;
const START_PAGE = 1;

const TabTitle = ({ value, name, docked }: { value: string; name: string; docked: boolean }) => {
    const [__] = useTranslator();
    const searchText = useSelector((state: IReaderRootState) => state.search.textSearch);
    const title = value === "tab-search" && searchText ?
        __("reader.marks.searchResult", { searchText: searchText.slice(0, 20) }) : name;
    return docked ?
        <VisuallyHidden elementType="div"><h2>{title}</h2></VisuallyHidden> :
        <div className={stylesSettings.settings_tab_title}><h2>{title}</h2></div>;
};

export const ReaderMenu: React.FC<IBaseProps> = (props) => {
    const { /* toggleMenu */ pdfToc, isDivina, isPdf, isAudiobook, focusMainAreaLandmarkAndCloseMenu,
        pdfNumberOfPages, currentLocation, goToLocator, goToPdfAnnotation /*openedSection: tabValue, setOpenedSection: setTabValue*/ } = props;
    const isEpub = !isDivina && !isPdf && !isAudiobook;
    const { /*doFocus, annotationUUID,*/ handleLinkClick /*, resetAnnotationUUID*/ } = props;
    const r2Publication = useSelector((state: IReaderRootState) => state.reader.info.r2Publication);
    const dockingMode = useReaderConfig("readerDockingMode");
    const dockedMode = dockingMode !== "full";
    const setReaderConfig = useSaveReaderConfig();
    // memoization not needed here, onCick not passed as child component props (only event re-bind in local HTML element)
    // ... plus, see setDockingModeFull() and setDockingModeLeftSide() and setDockingModeRightSide() below which are the ones used in onClick!
    const requestedSection = useReaderConfig("readerMenuSection");
    const setSection = (value: string) => {
        setReaderConfig({ readerMenuSection: value });
    };
    const [__] = useTranslator();

    const popoverBoundary = React.useRef<HTMLDivElement>();

    // const pubId = useSelector((state: IReaderRootState) => state.reader.info.publicationIdentifier);
    const searchEnable = useSelector((state: IReaderRootState) => state.search.enable);
    // const bookmarks = useSelector((state: IReaderRootState) => state.reader.bookmark).map(([, v]) => v);
    // const annotations = useSelector((state: IReaderRootState) => state.reader.annotation).map(([, v]) => v);
    const readerConfig = useSelector((state: IReaderRootState) => state.reader.config);

    const dispatch = useDispatch();

    const [serialAnnotator, setSerialAnnotatorMode] = React.useState(false);

    React.useEffect(() => {
        console.log("Reader MENU set serialAnnotator mode to ", serialAnnotator);
        (window as any).__annotation_noteAutomaticallyCreatedOnNoteTakingAKASerialAnnotator = serialAnnotator;
        if (isPdf) {
            createOrGetPdfEventBus().dispatch("annotations:set-instant-mode", {
                enabled: serialAnnotator,
            });
        }
    }, [isPdf, serialAnnotator]);

    const dockedModeRef = React.useRef<HTMLButtonElement>();
    const tabModeRef = React.useRef<HTMLDivElement>();

    // const annotationDivRef = React.useRef<HTMLDivElement>();

    // React.useEffect(() => {
    //     console.log("##########");
    //     console.log(`USE EFFECT [annotationUUID=${annotationUUID}] [doFocus=${doFocus}] [tabValue=${tabValue}] [dockedMode=${dockingMode}]`);
    //     console.log("##########");
    //     if (annotationUUID) {
    //         setTimeout(() => {
    //             const elem = document.getElementById(annotationUUID) as HTMLDivElement;
    //             if (elem) {
    //                 console.log(`annotationDiv found "(${elem.tagName})" and Focus on [${annotationUUID}]`);
    //                 // annotationDivRef.current = elem;
    //                 // TODO: what is the logic for stealing focus here? The result of keyboard or mouse interaction?
    //                 elem.focus();

    //             } else {
    //                 console.log(`annotationUUID=${annotationUUID} not found!`);
    //             }
    //         }, 1);
    //     } else if (dockingMode !== "full") {
    //         setTimeout(() => {
    //             if (dockedModeRef.current) {

    //                 console.log("Focus on docked mode combobox");

    //                 // TODO: what is the logic for stealing focus here? The result of keyboard or mouse interaction?
    //                 dockedModeRef.current.focus();
    //             } else {
    //                 console.error("!no dockedModeRef on combobox");
    //             }
    //         }, 1);
    //     } else {
    //     }
    // }, [tabValue, annotationUUID, doFocus, dockingMode]);

    if (!r2Publication) {
        return <>Critical Error no R2Publication available</>;
    }

    const TabItem = [
        {
            id: 0,
            value: "tab-toc",
            name: __("reader.marks.toc"),
            disabled: (!r2Publication.TOC?.length) && (!r2Publication.Spine?.length),
            svg: TocIcon,
            show: true,
        },
        {
            id: 1,
            value: "tab-landmark",
            name: __("reader.marks.landmarks"),
            disabled: !r2Publication.Landmarks?.length,
            svg: LandmarkIcon,
            show: true,
        },
        {
            id: 2,
            value: "tab-search",
            name: __("reader.marks.search"),
            disabled: isPdf,
            svg: SearchIcon,
            show: isEpub,
        },
        {
            id: 3,
            value: "tab-gotopage",
            name: __("reader.marks.goTo"),
            disabled: !getPageNavigationSource(r2Publication, props),
            svg: TargetIcon,
            show: isPdf || isEpub,
        },
        {
            id: 4,
            value: "tab-bookmark",
            name: __("reader.marks.bookmarks"),
            disabled: false,
            svg: BookmarkIcon,
            show: true,
            separatorBefore: true,
        },
        {
            id: 5,
            value: "tab-annotation",
            name: __("reader.marks.annotations"),
            disabled: false,
            svg: AnnotationIcon,
            show: isPdf || isEpub,
        },
    ];

    const visibleTabs = TabItem.filter(tab => tab.show);
    const options = visibleTabs.map(({ id, value, name, svg, disabled }) => ({ id, value, name, svg, disabled }));
    const optionDisabled = options.filter(option => option.disabled).map(option => option.id);
    const selected = options.find(option => option.value === requestedSection && !option.disabled)
        ?? options.find(option => !option.disabled);
    const section = selected.value;

    const TabTriggers = visibleTabs.map(tab => (
        <Tab
            key={tab.value}
            id={tab.value}
            data-focus-id={tab.value === section ? "reader-menu-nav" : undefined}
            data-separator-before={tab.separatorBefore || undefined}
            data-value={tab.value}
            isDisabled={tab.disabled}
        >
            <SVG ariaHidden svg={tab.svg} />
            <span>{tab.name}</span>
        </Tab>
    ));

    const panelProps = (id: string, className?: string) => ({
        id,
        focusId: `reader-menu-${id}`,
        selectedKey: section,
        dockedMode,
        label: options.find(option => option.value === id)?.name ?? "",
        className: classNames(dockedMode ? stylesSettings.docked_settings_tab : stylesSettings.settings_tab, className),
    });

    const linkProps = { isRTLfn: isRTLFunction(r2Publication), handleLinkClick, dockedMode };
    const toc = isPdf ? pdfToc : (r2Publication.TOC?.length ? r2Publication.TOC : r2Publication.Spine);

    const advancedAnnotationsOnChange = () => {
        setSerialAnnotatorMode(!serialAnnotator);
    };
    const quickAnnotationsOnChange = () => {
        dispatch(readerActions.setConfig.build({ annotation_popoverNotOpenOnNoteTaking: !readerConfig.annotation_popoverNotOpenOnNoteTaking }));
    };
    const marginAnnotationsOnChange = () => {
        const annotation_defaultDrawView = readerConfig.annotation_defaultDrawView === "margin" ? "annotation" : "margin";

        console.log(`marginAnnotationsToggleSwitch : highlight=${annotation_defaultDrawView}`);
        dispatch(readerActions.setConfig.build({ annotation_defaultDrawView }));

        const href1 = currentLocation?.locator?.href;
        const href2 = currentLocation?.secondWebViewHref;
        dispatch(readerLocalActionLocatorHrefChanged.build(href1, href1, href2, href2));
    };
    const hideAnnotationOnChange = () => {
        const annotation_defaultDrawView = readerConfig.annotation_defaultDrawView === "hide" ? "annotation" : "hide";

        console.log(`hideAnnotationsToggleSwitch : highlight=${annotation_defaultDrawView}`);
        dispatch(readerActions.setConfig.build({ annotation_defaultDrawView }));

        const href1 = currentLocation?.locator?.href;
        const href2 = currentLocation?.secondWebViewHref;
        dispatch(readerLocalActionLocatorHrefChanged.build(href1, href1, href2, href2));
    };

    const panels = (
        <div className={stylesSettings.settings_content} ref={popoverBoundary} style={{ marginTop: dockedMode ? 0 : undefined }}>
            <TabPanelsOrFragment dockedMode={dockedMode}>
                <TabTitle value={section} name={selected.name} docked={dockedMode} />
                <TabPanelOrRegion {...panelProps("tab-toc")}>
                    {toc?.length ? <ReaderLinkTree {...linkProps} currentLocation={currentLocation} label={__("reader.marks.toc")} links={toc} /> :
                        <p>{__("reader.toc.publicationNoToc")}</p>}
                </TabPanelOrRegion>

                <TabPanelOrRegion {...panelProps("tab-landmark")}>
                    {r2Publication.Landmarks && <ReaderLinkTree {...linkProps} landmarks label={__("reader.marks.landmarks")} links={r2Publication.Landmarks} />}
                </TabPanelOrRegion>

                <TabPanelOrRegion {...panelProps("tab-bookmark", stylesBookmarks.bookmarks_tab)}>
                    <BookmarkList popoverBoundary={popoverBoundary.current} goToLocator={goToLocator} hideBookmarkOnChange={hideAnnotationOnChange} START_PAGE={START_PAGE} selectionIsSet={selectionIsSet} MAX_MATCHES_PER_PAGE={MAX_MATCHES_PER_PAGE} />
                </TabPanelOrRegion>

                <TabPanelOrRegion {...panelProps("tab-annotation", dockedMode ? stylesAnnotations.docked_annotations_tab : stylesAnnotations.annotations_tab)}>
                    <AnnotationList
                        goToLocator={goToLocator}
                        goToPdfAnnotation={goToPdfAnnotation}
                        isPdf={isPdf}
                        // resetAnnotationUUID={resetAnnotationUUID}
                        // doFocus={doFocus}
                        popoverBoundary={popoverBoundary.current}
                        advancedAnnotationsOnChange={advancedAnnotationsOnChange}
                        quickAnnotationsOnChange={quickAnnotationsOnChange}
                        marginAnnotationsOnChange={marginAnnotationsOnChange}
                        hideAnnotationOnChange={hideAnnotationOnChange}
                        serialAnnotator={serialAnnotator}
                        START_PAGE={START_PAGE}
                        selectionIsSet={selectionIsSet}
                        MAX_MATCHES_PER_PAGE={MAX_MATCHES_PER_PAGE}
                    />
                </TabPanelOrRegion>

                <TabPanelOrRegion {...panelProps("tab-search", stylesPopoverDialog.search_container)}>
                    {searchEnable
                        ? <ReaderMenuSearch
                            focusMainAreaLandmarkAndCloseMenu={focusMainAreaLandmarkAndCloseMenu}
                            dockedMode={dockedMode}
                        />
                        : <p className={stylesPopoverDialog.correspondances}>{__("reader.picker.search.notFound")}</p>}
                </TabPanelOrRegion>

                <TabPanelOrRegion {...panelProps("tab-gotopage")}>
                    <GoToPageSection totalPages={isPdf && pdfNumberOfPages ? pdfNumberOfPages : 0} {...props} />
                </TabPanelOrRegion>
            </TabPanelsOrFragment>
        </div>
    );

    return (
        <div style={{ minHeight: "inherit" }}>
            <VisuallyHidden elementType="div">
                <Dialog.Title asChild>
                    <h1>{__("reader.navigation.openTableOfContentsTitle")}</h1>
                </Dialog.Title>
            </VisuallyHidden>
            {dockedMode ? (
                <>
                    <DockedHeader dockedMode dockingMode={dockingMode} isEpub={isEpub} setSection={setSection}
                        dockedModeRef={dockedModeRef} options={options} optionSelected={selected.id}
                        optionDisabled={optionDisabled} section={section} panel="menu" />
                    <div className={stylesSettings.settings_container}>{panels}</div>
                </>
            ) : (
                <Tabs selectedKey={section} onSelectionChange={(key) => setSection(key.toString())}
                    orientation="vertical" className={stylesSettings.settings_container}>
                    <TabList aria-label={__("reader.navigation.openTableOfContentsTitle")} ref={tabModeRef} className={stylesSettings.settings_tabslist} aria-orientation="vertical" data-orientation="vertical">
                        {TabTriggers}
                    </TabList>
                    {panels}
                    <ModalControlButtons dockedMode={false} />
                </Tabs>
            )}
        </div>
    );
};
