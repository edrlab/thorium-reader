// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { langStringIsRTL } from "@r2-shared-js/_utils/language-string";
import { sortObject } from "@r2-utils-js/_utils/JsonUtils";
import classNames from "classnames";
import os from "node:os";
import * as React from "react";
import { FocusScope } from "react-aria";
import { Button, DialogTrigger, OverlayArrow, Popover, Dialog as PopoverDialog, Pressable, Tooltip, TooltipTrigger } from "react-aria-components";
import FocusLock from "react-focus-lock";
import { connect } from "react-redux";
import { DEBUG_KEYBOARD, defaultKeyboardShortcuts, keyboardShortcutMatches, keyboardShortcutsMatch, TKeyboardShortcut, TKeyboardShortcutId, TKeyboardShortcutScopeZone, TKeyboardShortcutsMap } from "readium-desktop/common/keyboard";
import { ToastType } from "readium-desktop/common/models/toast";
import { keyboardActions, settingsActions, toastActions } from "readium-desktop/common/redux/actions/";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";
import { trimNormaliseWhitespaceAndCollapse } from "readium-desktop/common/string";
import * as SaveIcon from "readium-desktop/renderer/assets/icons/floppydisk-icon.svg";
import * as InfoIcon from "readium-desktop/renderer/assets/icons/info-icon.svg";
import * as MacCmdIcon from "readium-desktop/renderer/assets/icons/maccommand-icon.svg";
import * as MacOptionIcon from "readium-desktop/renderer/assets/icons/macoption-icon.svg";
import * as MenuIcon from "readium-desktop/renderer/assets/icons/menu.svg";
import * as EditIcon from "readium-desktop/renderer/assets/icons/pen-icon.svg";
import * as ShiftIcon from "readium-desktop/renderer/assets/icons/shift-icon.svg";
import { SettingsCheckbox } from "./SettingsCheckbox";
import * as WindowsIcon from "readium-desktop/renderer/assets/icons/windows-icon.svg";
import * as stylesBlocks from "readium-desktop/renderer/assets/styles/components/blocks.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import * as stylesDropDown from "readium-desktop/renderer/assets/styles/components/dropdown.scss";
import * as stylesInputs from "readium-desktop/renderer/assets/styles/components/inputs.scss";
import * as stylesKeys from "readium-desktop/renderer/assets/styles/components/keyboardsShortcuts.scss";
import * as stylesSettings from "readium-desktop/renderer/assets/styles/components/settings.scss";
import * as stylesGlobal from "readium-desktop/renderer/assets/styles/global.scss";
import {
    TranslatorProps, withTranslator,
} from "readium-desktop/renderer/common/components/hoc/translator";
import { PrettifyKeyboardShortcut } from "readium-desktop/renderer/common/components/Keyboard";
import { OVERLAY_Z_INDEX, PopoverArrow } from "readium-desktop/renderer/common/components/overlayHelpers";
import { useSelector } from "readium-desktop/renderer/common/hooks/useSelector";
import {
    applyKeyboardLayoutMap,
    ensureKeyboardListenerIsInstalled, getKeyboardCodes, invalidateKeyboardLayoutMap,
    textualizeKeyboardShortcut,
    TKeyboardDocument,
    toUpperIfSimpleLowerCase,
} from "readium-desktop/renderer/common/keyboard";
import { TDispatch } from "readium-desktop/typings/redux";
import { ObjectKeys } from "readium-desktop/utils/object-keys-values";
import SVG from "../../../common/components/SVG";
import { useDispatch } from "../../../common/hooks/useDispatch";
import { useTranslator } from "../../../common/hooks/useTranslator";

const _isMac = os.platform() === "darwin";
const _isWindows = os.platform() === "win32";
// const isLinux = !isMac && !isWindows;
const DETECTED_OS: "Windows" | "MacOS" | "Linux" = _isWindows ? "Windows" : _isMac ? "MacOS" : "Linux";

type TKeyboardShortcutsMapNameDescription = Record<keyof TKeyboardShortcutsMap, {
    name: string;
    description?: string;
}>;

// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface IBaseProps extends TranslatorProps {
}
// IProps may typically extend:
// RouteComponentProps
// ReturnType<typeof mapStateToProps>
// ReturnType<typeof mapDispatchToProps>
// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface IProps extends IBaseProps, ReturnType<typeof mapStateToProps>, ReturnType<typeof mapDispatchToProps> {
}

interface IState {
    displayKeyboardShortcuts: boolean;
    editKeyboardShortcutId: TKeyboardShortcutId | undefined;
    editKeyboardShortcutData: TKeyboardShortcut | undefined;
    editAction?: "capture" | "change";
    tooltipOpen: TKeyboardShortcutId | undefined;
    inlineHelp: boolean;
    searchItem: string | undefined;
    refresh: number;
}

export const AdvancedTrigger = () => {
    const [ __ ]= useTranslator();
    // const locale = useSelector((state: IRendererCommonRootState) => state.i18n.locale);
    const locale = useSelector((state: ICommonRootState) => state.i18n.locale);
    const isRTL = langStringIsRTL(locale);
    const dispatch = useDispatch();

    const onClickKeyboardShortcutsShow = () => {
        dispatch(keyboardActions.showShortcuts.build(true));
    };

    const onClickKeyboardShortcutsReload = (defaults: boolean) => {
        dispatch(keyboardActions.reloadShortcuts.build(defaults));
    };

    return (
        <DialogTrigger>
            <Pressable>
                <button aria-label={__("settings.keyboard.advancedMenu")}>
                    <SVG
                        ariaHidden
                        className={classNames(stylesButtons.button_secondary_blue, stylesKeys.advanced_trigger)}
                        svg={MenuIcon}
                    />
                </button>
            </Pressable>
            <Popover
                placement="bottom"
                offset={5}
                crossOffset={0}
                containerPadding={0}
                className={stylesDropDown.PopoverContent}
                style={{ zIndex: OVERLAY_Z_INDEX }}
            >
                <PopoverDialog aria-label={__("settings.keyboard.advancedMenu")}>
                    <FocusScope autoFocus>
                        <div className={stylesDropDown.dropdown_menu}>
                            <button dir={isRTL ? "rtl" : "ltr"} onClick={() => onClickKeyboardShortcutsReload(true)}>
                                {__("settings.keyboard.resetDefaults")}
                            </button>
                            <button dir={isRTL ? "rtl" : "ltr"} onClick={() => onClickKeyboardShortcutsShow()}>
                                {__("settings.keyboard.editUserJson")}
                            </button>
                            <button dir={isRTL ? "rtl" : "ltr"} onClick={() => onClickKeyboardShortcutsReload(false)}>
                                {__("settings.keyboard.loadUserJson")}
                            </button>
                        </div>
                        <PopoverArrow className={stylesDropDown.PopoverArrow} aria-hidden />
                    </FocusScope>
                </PopoverDialog>
            </Popover>
        </DialogTrigger>
    );
};


class KeyboardSettings extends React.Component<IProps, IState> {

    private readonly shortWindow = window.matchMedia?.("(max-height: 500px)");
    private readonly onHelpLayoutChange = (event: MediaQueryListEvent) => this.setState({ inlineHelp: event.matches });
    private selectRef: React.RefObject<HTMLSelectElement>;
    private contentRef: React.RefObject<HTMLUListElement>;
    private _keyboardSinkIsActive: boolean;

    constructor(props: IProps) {
        super(props);

        this.state = {
            displayKeyboardShortcuts: false,
            editKeyboardShortcutId: undefined,
            editKeyboardShortcutData: undefined,
            tooltipOpen: undefined,
            inlineHelp: this.shortWindow?.matches ?? false,
            searchItem: "",
            refresh: 0,
        };
        this.onKeyUp = this.onKeyUp.bind(this);

        this.selectRef = React.createRef<HTMLSelectElement>();
        this.contentRef = React.createRef<HTMLUListElement>();

        this._keyboardSinkIsActive = false;
    }

    // public componentWillMount() {
    //     invalidateKeyboardLayoutMap(this.props.keyboardShortcuts).then((_changed) => { /* noop */ }).catch((_err) => { /* noop */ });
    // }

    public componentDidMount() {
        ensureKeyboardListenerIsInstalled();
        this.shortWindow?.addEventListener("change", this.onHelpLayoutChange);

        document.addEventListener("keyup", this.onKeyUp, {
            once: false,
            passive: false,
            capture: true,
        });

        invalidateKeyboardLayoutMap(this.props.keyboardShortcuts).then((changed) => { if (changed) { console.log("KEYBOARD CHANGED1"); this.setState({ refresh: this.state.refresh + 1 }); /* this.forceUpdate(); */ } }).catch((_err) => { /* noop */ });
    }

    public componentDidUpdate(oldProps: IProps) {
        if (!keyboardShortcutsMatch(oldProps.keyboardShortcuts, this.props.keyboardShortcuts)) {
            invalidateKeyboardLayoutMap(this.props.keyboardShortcuts).then((changed) => { if (changed) { console.log("KEYBOARD CHANGED2"); this.setState({ refresh: this.state.refresh + 1 }); /* this.forceUpdate(); */ } }).catch((_err) => { /* noop */ });
        }
    }

    public componentWillUnmount() {
        document.removeEventListener("keyup", this.onKeyUp, true);
        this.shortWindow?.removeEventListener("change", this.onHelpLayoutChange);
    }

    public render(): React.ReactElement<{}> {
        const { __, locale } = this.props;

        const isRTL = langStringIsRTL(locale);

        const isSearchEmpty = !this.state.searchItem || this.state.searchItem.trim() === "";
        const searchItem = isSearchEmpty ? undefined : trimNormaliseWhitespaceAndCollapse(this.state.searchItem).toLowerCase();
        // console.log(`<${this.state.searchItem}>`, `<${searchItem}>`);

        const cleanNames = sortObject({
            AddBookmarkWithLabel: {
                name: `${__("settings.keyboard.list.AddBookmarkWithLabel.name")}`,
                description: `${__("settings.keyboard.list.AddBookmarkWithLabel.description")}`,
            },
            AnnotationsCreate: {
                name: `${__("settings.keyboard.list.AnnotationsCreate.name")}`,
                description: `${__("settings.keyboard.list.AnnotationsCreate.description")}`,
            },
            AnnotationsCreateQuick: {
                name: `${__("settings.keyboard.list.AnnotationsCreateQuick.name")}`,
                description: `${__("settings.keyboard.list.AnnotationsCreateQuick.description")}`,
            },
            AnnotationsToggleMargin: {
                name: `${__("settings.keyboard.list.AnnotationsToggleMargin.name")}`,
                description: `${__("settings.keyboard.list.AnnotationsToggleMargin.description")}`,
            },
            AudioNext: {
                name: `${__("settings.keyboard.list.AudioNext.name")}`,
                description: `${__("settings.keyboard.list.AudioNext.description")}`,
            },
            AudioNextAlt: {
                name: `${__("settings.keyboard.list.AudioNextAlt.name")}`,
                description: `${__("settings.keyboard.list.AudioNextAlt.description")}`,
            },
            AudioPlayPause: {
                name: `${__("settings.keyboard.list.AudioPlayPause.name")}`,
                description: `${__("settings.keyboard.list.AudioPlayPause.description")}`,
            },
            AudioPrevious: {
                name: `${__("settings.keyboard.list.AudioPrevious.name")}`,
                description: `${__("settings.keyboard.list.AudioPrevious.description")}`,
            },
            AudioPreviousAlt: {
                name: `${__("settings.keyboard.list.AudioPreviousAlt.name")}`,
                description: `${__("settings.keyboard.list.AudioPreviousAlt.description")}`,
            },
            AudioStop: {
                name: `${__("settings.keyboard.list.AudioStop.name")}`,
                description: `${__("settings.keyboard.list.AudioStop.description")}`,
            },
            CloseReader: {
                name: `${__("settings.keyboard.list.CloseReader.name")}`,
                description: `${__("settings.keyboard.list.CloseReader.description")}`,
            },
            AudioSpeedReset: {
                name: `${__("settings.keyboard.list.AudioSpeedReset.name")}`,
                description: `${__("settings.keyboard.list.AudioSpeedReset.description")}`,
            },
            AudioSpeedDecrease: {
                name: `${__("settings.keyboard.list.AudioSpeedDecrease.name")}`,
                description: `${__("settings.keyboard.list.AudioSpeedDecrease.description")}`,
            },
            AudioSpeedIncrease: {
                name: `${__("settings.keyboard.list.AudioSpeedIncrease.name")}`,
                description: `${__("settings.keyboard.list.AudioSpeedIncrease.description")}`,
            },
            FXLZoomIn: {
                name: `${__("settings.keyboard.list.FXLZoomIn.name")}`,
                description: `${__("settings.keyboard.list.FXLZoomIn.description")}`,
            },
            FXLZoomOut: {
                name: `${__("settings.keyboard.list.FXLZoomOut.name")}`,
                description: `${__("settings.keyboard.list.FXLZoomOut.description")}`,
            },
            FXLZoomReset: {
                name: `${__("settings.keyboard.list.FXLZoomReset.name")}`,
                description: `${__("settings.keyboard.list.FXLZoomReset.description")}`,
            },
            FocusMain: {
                name: `${__("settings.keyboard.list.FocusMain.name")}`,
                description: `${__("settings.keyboard.list.FocusMain.description")}`,
            },
            FocusMainDeep: {
                name: `${__("settings.keyboard.list.FocusMainDeep.name")}`,
                description: `${__("settings.keyboard.list.FocusMainDeep.description")}`,
            },
            FocusReaderGotoPage: {
                name: `${__("settings.keyboard.list.FocusReaderGotoPage.name")}`,
                description: `${__("settings.keyboard.list.FocusReaderGotoPage.description")}`,
            },
            FocusReaderNavigation: {
                name: `${__("settings.keyboard.list.FocusReaderNavigation.name")}`,
                description: `${__("settings.keyboard.list.FocusReaderNavigation.description")}`,
            },
            FocusReaderNavigationAnnotations: {
                name: `${__("settings.keyboard.list.FocusReaderNavigationAnnotations.name")}`,
                description: `${__("settings.keyboard.list.FocusReaderNavigationAnnotations.description")}`,
            },
            FocusReaderNavigationBookmarks: {
                name: `${__("settings.keyboard.list.FocusReaderNavigationBookmarks.name")}`,
                description: `${__("settings.keyboard.list.FocusReaderNavigationBookmarks.description")}`,
            },
            FocusReaderNavigationSearch: {
                name: `${__("settings.keyboard.list.FocusReaderNavigationSearch.name")}`,
                description: `${__("settings.keyboard.list.FocusReaderNavigationSearch.description")}`,
            },
            FocusReaderNavigationTOC: {
                name: `${__("settings.keyboard.list.FocusReaderNavigationTOC.name")}`,
                description: `${__("settings.keyboard.list.FocusReaderNavigationTOC.description")}`,
            },
            FocusReaderSettings: {
                name: `${__("settings.keyboard.list.FocusReaderSettings.name")}`,
                description: `${__("settings.keyboard.list.FocusReaderSettings.description")}`,
            },
            FocusSearch: {
                name: `${__("settings.keyboard.list.FocusSearch.name")}`,
                description: `${__("settings.keyboard.list.FocusSearch.description")}`,
            },
            FocusToolbar: {
                name: `${__("settings.keyboard.list.FocusToolbar.name")}`,
                description: `${__("settings.keyboard.list.FocusToolbar.description")}`,
            },
            NavigateNextChapter: {
                name: `${__("settings.keyboard.list.NavigateNextChapter.name")}`,
                description: `${__("settings.keyboard.list.NavigateNextChapter.description")}`,
            },
            NavigateNextChapterAlt: {
                name: `${__("settings.keyboard.list.NavigateNextChapterAlt.name")}`,
                description: `${__("settings.keyboard.list.NavigateNextChapterAlt.description")}`,
            },
            NavigateNextHistory: {
                name: `${__("settings.keyboard.list.NavigateNextHistory.name")}`,
                description: `${__("settings.keyboard.list.NavigateNextHistory.description")}`,
            },
            NavigateNextLibraryPage: {
                name: `${__("settings.keyboard.list.NavigateNextLibraryPage.name")}`,
                description: `${__("settings.keyboard.list.NavigateNextLibraryPage.description")}`,
            },
            NavigateNextLibraryPageAlt: {
                name: `${__("settings.keyboard.list.NavigateNextLibraryPageAlt.name")}`,
                description: `${__("settings.keyboard.list.NavigateNextLibraryPageAlt.description")}`,
            },
            NavigateNextOPDSPage: {
                name: `${__("settings.keyboard.list.NavigateNextOPDSPage.name")}`,
                description: `${__("settings.keyboard.list.NavigateNextOPDSPage.description")}`,
            },
            NavigateNextOPDSPageAlt: {
                name: `${__("settings.keyboard.list.NavigateNextOPDSPageAlt.name")}`,
                description: `${__("settings.keyboard.list.NavigateNextOPDSPageAlt.description")}`,
            },
            NavigateNextPage: {
                name: `${__("settings.keyboard.list.NavigateNextPage.name")}`,
                description: `${__("settings.keyboard.list.NavigateNextPage.description")}`,
            },
            NavigateNextPageAlt: {
                name: `${__("settings.keyboard.list.NavigateNextPageAlt.name")}`,
                description: `${__("settings.keyboard.list.NavigateNextPageAlt.description")}`,
            },
            NavigatePreviousChapter: {
                name: `${__("settings.keyboard.list.NavigatePreviousChapter.name")}`,
                description: `${__("settings.keyboard.list.NavigatePreviousChapter.description")}`,
            },
            NavigatePreviousChapterAlt: {
                name: `${__("settings.keyboard.list.NavigatePreviousChapterAlt.name")}`,
                description: `${__("settings.keyboard.list.NavigatePreviousChapterAlt.description")}`,
            },
            NavigatePreviousHistory: {
                name: `${__("settings.keyboard.list.NavigatePreviousHistory.name")}`,
                description: `${__("settings.keyboard.list.NavigatePreviousHistory.description")}`,
            },
            NavigatePreviousLibraryPage: {
                name: `${__("settings.keyboard.list.NavigatePreviousLibraryPage.name")}`,
                description: `${__("settings.keyboard.list.NavigatePreviousLibraryPage.description")}`,
            },
            NavigatePreviousLibraryPageAlt: {
                name: `${__("settings.keyboard.list.NavigatePreviousLibraryPageAlt.name")}`,
                description: `${__("settings.keyboard.list.NavigatePreviousLibraryPageAlt.description")}`,
            },
            NavigatePreviousOPDSPage: {
                name: `${__("settings.keyboard.list.NavigatePreviousOPDSPage.name")}`,
                description: `${__("settings.keyboard.list.NavigatePreviousOPDSPage.description")}`,
            },
            NavigatePreviousOPDSPageAlt: {
                name: `${__("settings.keyboard.list.NavigatePreviousOPDSPageAlt.name")}`,
                description: `${__("settings.keyboard.list.NavigatePreviousOPDSPageAlt.description")}`,
            },
            NavigatePreviousPage: {
                name: `${__("settings.keyboard.list.NavigatePreviousPage.name")}`,
                description: `${__("settings.keyboard.list.NavigatePreviousPage.description")}`,
            },
            NavigatePreviousPageAlt: {
                name: `${__("settings.keyboard.list.NavigatePreviousPageAlt.name")}`,
                description: `${__("settings.keyboard.list.NavigatePreviousPageAlt.description")}`,
            },
            NavigateToBegin: {
                name: `${__("settings.keyboard.list.NavigateToBegin.name")}`,
                description: `${__("settings.keyboard.list.NavigateToBegin.description")}`,
            },
            NavigateToEnd: {
                name: `${__("settings.keyboard.list.NavigateToEnd.name")}`,
                description: `${__("settings.keyboard.list.NavigateToEnd.description")}`,
            },
            OpenReaderInfo: {
                name: `${__("settings.keyboard.list.OpenReaderInfo.name")}`,
                description: `${__("settings.keyboard.list.OpenReaderInfo.description")}`,
            },
            OpenReaderInfoWhereAmI: {
                name: `${__("settings.keyboard.list.OpenReaderInfoWhereAmI.name")}`,
                description: `${__("settings.keyboard.list.OpenReaderInfoWhereAmI.description")}`,
            },
            SearchNext: {
                name: `${__("settings.keyboard.list.SearchNext.name")}`,
                description: `${__("settings.keyboard.list.SearchNext.description")}`,
            },
            SearchNextAlt: {
                name: `${__("settings.keyboard.list.SearchNextAlt.name")}`,
                description: `${__("settings.keyboard.list.SearchNextAlt.description")}`,
            },
            SearchPrevious: {
                name: `${__("settings.keyboard.list.SearchPrevious.name")}`,
                description: `${__("settings.keyboard.list.SearchPrevious.description")}`,
            },
            SearchPreviousAlt: {
                name: `${__("settings.keyboard.list.SearchPreviousAlt.name")}`,
                description: `${__("settings.keyboard.list.SearchPreviousAlt.description")}`,
            },
            SpeakReaderInfoWhereAmI: {
                name: `${__("settings.keyboard.list.SpeakReaderInfoWhereAmI.name")}`,
                description: `${__("settings.keyboard.list.SpeakReaderInfoWhereAmI.description")}`,
            },
            ToggleBookmark: {
                name: `${__("settings.keyboard.list.ToggleBookmark.name")}`,
                description: `${__("settings.keyboard.list.ToggleBookmark.description")}`,
            },
            ToggleReaderFullscreen: {
                name: `${__("settings.keyboard.list.ToggleReaderFullscreen.name")}`,
                description: `${__("settings.keyboard.list.ToggleReaderFullscreen.description")}`,
            },
            ToggleReaderZenMode: {
                name: `${__("settings.keyboard.list.ToggleReaderZenMode.name")}`,
                description: `${__("settings.keyboard.list.ToggleReaderZenMode.description")}`,
            },
            ToggleCaretBrowsing: {
                name: __("settings.keyboard.list.ToggleCaretBrowsing.name"),
                description: __("settings.keyboard.list.ToggleCaretBrowsing.description"),
            },
            ToggleScreenReaderOptimize: {
                name: `${__("settings.keyboard.list.ToggleScreenReaderOptimize.name")}`,
                description: `${__("settings.keyboard.list.ToggleScreenReaderOptimize.description")}`,
            },
            Print: {
                name: `${__("settings.keyboard.list.Print.name")}`,
                description: `${__("settings.keyboard.list.Print.description")}`,
            },
        } satisfies TKeyboardShortcutsMapNameDescription) as TKeyboardShortcutsMapNameDescription;

        const shortcuts = ObjectKeys(sortObject(this.props.keyboardShortcuts) as TKeyboardShortcutsMap);
        const filteredShortcuts = isSearchEmpty ? shortcuts : shortcuts.filter(key =>
            cleanNames[key].name.toLowerCase().includes(searchItem) ||
            cleanNames[key].description?.toLowerCase().includes(searchItem),
        );

        const exportHtml = () => {
            const element = this.contentRef?.current;

            if (element) {
                let htmlContent = element.outerHTML;

                const replaceSvgWithSpanName = (html: string): string => {
                    const parser = new DOMParser();
                    const doc = parser.parseFromString(html, "text/html");
                    const spans = doc.querySelectorAll("span[title]");

                    spans.forEach((span) => {
                        const spanName = span.getAttribute("title") || "";
                        span.innerHTML = `${spanName} + `;
                    });

                    return doc.body.innerHTML;
                };

                htmlContent = replaceSvgWithSpanName(htmlContent);


                const getCssStyles = (): string => {
                    let css = "";
                    const styleSheets = document.styleSheets;

                    for (let i = 0; i < styleSheets.length; i++) {
                        const rules = styleSheets[i].cssRules;
                        if (rules) {
                            for (let j = 0; j < rules.length; j++) {
                                css += rules[j].cssText;
                            }
                        }
                    }
                    return css;
                };

                const cssStyles = getCssStyles();

                const completeHtml = `
        <!DOCTYPE html>
        <html lang="en">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <title>THORIUM DESKTOP Keyboard Shortcuts</title>
          <style>
            ${cssStyles}
            h1, h2 {
            text-align: center
            }
            .keyshortElement_container {
                border-bottom: none
            }
          </style>
        </head>
        <body>
            <h1>THORIUM DESKTOP</h1>
            <h2>Keyboard Shortcuts</h2>
          ${htmlContent}
        </body>
        </html>
      `;

                const blob = new Blob([completeHtml], { type: "text/html" });

                const link = document.createElement("a");
                link.href = URL.createObjectURL(blob);
                link.download = "thorium_shortcuts.html";

                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
            }
        };

        return (
            <>
                <section className={stylesSettings.section} style={{ gap: "0" }}>
                    <SettingsCheckbox name="disableTooltips" dir={isRTL ? "rtl" : "ltr"}
                        checked={this.props.disableKeyboardShortcutsTooltips}
                        onChange={() => this.props.toggleDisableKeyboardShortcutsTooltips(this.props.disableKeyboardShortcutsTooltips)}
                        label={__("settings.keyboard.disableTooltips")} />
                </section>
                <section onKeyDown={
                    this.state.editKeyboardShortcutId ? ((e: React.KeyboardEvent<HTMLDivElement>) => {
                        if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            const id = this.state.editKeyboardShortcutId;
                            this.onClickKeyboardShortcutEditCancel(this.state.editKeyboardShortcutId);
                            setTimeout(() => {
                                const el = document.getElementById(`keyEditButt_${id}`);
                                el?.blur();
                                el?.focus();
                            }, 100);
                        }
                    }) : undefined}>
                    <div className={classNames(stylesGlobal.d_flex, stylesButtons.button_outline_accessibility)}>
                    {/* {!this.state.editKeyboardShortcutId && (
                        <AdvancedTrigger
                        showKeyboardShortcuts={this.props.showKeyboardShortcuts}
                        reloadKeyboardShortcuts={this.props.reloadKeyboardShortcuts}
                        />
                            )
                        } */}
                        {/* <div className={stylesSettings.session_text}>
                            <SVG ariaHidden svg={InfoIcon} />
                            <p>{__("settings.keyboard.disclaimer")}</p>
                        </div> */}
                    </div>

                        <div>

                        <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
                            <input
                                dir={isRTL ? "rtl" : "ltr"}
                                type="text"
                                value={this.state.searchItem}
                                aria-label={__("settings.keyboard.searchPlaceholder")}
                                onChange={(e) => this.setState({ searchItem: e.target.value })}
                                placeholder={__("settings.keyboard.searchPlaceholder")}
                                style={{ width: "200px", borderRadius: "4px" }}
                            />
                            <button onClick={exportHtml} className={stylesButtons.button_secondary_blue}>{__("settings.keyboard.exportToHTML")}</button>
                        </div>
                        {filteredShortcuts.length ?
                            <ul className={stylesGlobal.p_0} ref={this.contentRef}>
                            {this.props.keyboardShortcuts &&
                            filteredShortcuts.map((id) => {
                                const def = this.props.keyboardShortcuts[id];
                                const hit = this.state.editKeyboardShortcutId === id;
                                const draft = hit ? this.state.editKeyboardShortcutData : def;
                                const conflicts = shortcuts.filter((other) => id !== other &&
                                    keyboardShortcutMatches(draft, this.props.keyboardShortcuts[other]) &&
                                    defaultKeyboardShortcuts[id]?.scope.some((scope) =>
                                        (defaultKeyboardShortcuts[other]?.scope as TKeyboardShortcutScopeZone[])?.includes(scope)));
                                const isDuplicated = conflicts.length > 0;
                                const conflictId = `shortcut-conflict-${id}`;
                                const warning = isDuplicated && <span id={conflictId}>
                                    {__("settings.keyboard.conflict", { commands: conflicts.map((other) => cleanNames[other].name).join(", ") })}
                                </span>;
                                const { name: cname, description: cdesc } = cleanNames[id];
                                const descriptionId = `shortcut-description-${id}`;
                                const shortcutLabel = <div style={{display: "flex", border: isDuplicated ? "2px solid red" : undefined}}>
                                    <strong className={stylesKeys.keyshortElement_title}>{cname}</strong>
                                    {cdesc &&
                                        <TooltipTrigger
                                            shouldCloseOnPress={!this.state.inlineHelp}
                                            isOpen={this.state.tooltipOpen === id}
                                            onOpenChange={(open) => this.setState({tooltipOpen: open ? id : undefined})}
                                            >
                                            <Button
                                                isDisabled={!!this.state.editKeyboardShortcutId && !hit}
                                                onClick={() => {
                                                    this.setState({ tooltipOpen: id });
                                                }}
                                                className={stylesKeys.shortcutHelpButton}
                                                aria-label={`${__("publication.accessibility.moreInformation")} (${cname})`}
                                                aria-describedby={descriptionId}>
                                                <SVG ariaHidden svg={InfoIcon} />
                                            </Button>
                                            {/* A floating tooltip would dismiss the inline help as the command list scrolls. */}
                                            {!this.state.inlineHelp && <Tooltip
                                                aria-hidden
                                                placement="top"
                                                offset={0}
                                                dir={isRTL ? "rtl" : "ltr"}
                                                className={classNames("tooltipKeyboardShortcut", stylesKeys.shortcutTooltip)}
                                            >
                                            <OverlayArrow><svg width={10} height={10} viewBox="0 0 8 8"><path d="M0 0 L4 4 L8 0" /></svg></OverlayArrow>
                                            <p className={"tooltipKeyboardShortcut_p"}>{cdesc}</p>
                                            </Tooltip>}
                                        </TooltipTrigger>
                                    }
                                    </div>;
                                const frag = <>
                                    <div
                                        style={{border: isDuplicated ? "2px solid orange" : undefined}}
                                        className={hit ? stylesKeys.keyshortElement_shortcut_container_edit : stylesKeys.keyshortElement_shortcut_container}>
                                        <div className={stylesKeys.keyshortElement_shortcut}>
                                            <PrettifyKeyboardShortcut def={def} descriptionId={`keyShortcut_${id}`} />
                                            <button
                                                id={`keyEditButt_${id}`}
                                                aria-describedby={`keyShortcut_${id}${isDuplicated && !hit ? " " + conflictId : ""}`}
                                                disabled={!!this.state.editKeyboardShortcutId && !hit}
                                                onClick={(_ev) => {
                                                    const id_ = id;
                                                    this.onClickKeyboardShortcutEditCancel(id);
                                                    // const el = ev.currentTarget;
                                                    setTimeout(() => {
                                                        const el = document.getElementById(`keyEditButt_${id_}`);
                                                        el?.blur();
                                                        el?.focus();
                                                    }, 100);
                                                }}
                                                aria-label={`${__("app.edit.title")} (${cname})`}
                                            ><SVG ariaHidden svg={EditIcon} /></button>
                                        </div>
                                        {(!hit || !this.state.editAction) && warning}
                                        {
                                        hit &&
                                        <>
                                            {this.editifyKeyboardShortcut(id, draft, cname, isDuplicated)}
                                            <div role="status" aria-atomic="true">
                                                {this.state.editAction === "capture" && this.stringifyKeyboardShortcut(draft) + " "}
                                                {this.state.editAction && warning}
                                            </div>
                                                <div className={stylesKeys.action_buttons_container}>
                                                    <button
                                                        id={`keyCancelButt_${id}`}
                                                        className={stylesButtons.button_secondary_blue}
                                                        onClick={(_ev) => {
                                                            const id_ = id;
                                                            this.onClickKeyboardShortcutEditCancel(id);
                                                            // const el = ev.currentTarget;
                                                            setTimeout(() => {
                                                                const el = document.getElementById(`keyEditButt_${id_}`);
                                                                el?.blur();
                                                                el?.focus();
                                                            }, 100);
                                                        }}
                                                        aria-label={`${__("settings.keyboard.cancel")} (${cname}) ${this.stringifyKeyboardShortcut(this.state.editKeyboardShortcutData)}`}
                                                        // title={`${__("settings.keyboard.cancel")} (${id}) ${this.stringifyKeyboardShortcut(this.state.editKeyboardShortcutData)}`}
                                                        >
                                                        {hit ?
                                                        __("settings.keyboard.cancel") : ""}
                                                    </button>
                                                    <button
                                                        className={stylesButtons.button_primary_blue}
                                                        onClick={(_ev) => {
                                                            const id_ = id;
                                                            this.onClickKeyboardShortcutSave(id);
                                                            setTimeout(() => {
                                                                const el = document.getElementById(`keyEditButt_${id_}`);
                                                                el?.blur();
                                                                el?.focus();
                                                            }, 100);
                                                        }}
                                                        aria-label={`${__("settings.keyboard.save")} (${cname}) ${this.stringifyKeyboardShortcut(this.state.editKeyboardShortcutData)}`}
                                                        aria-describedby={isDuplicated ? conflictId : undefined}
                                                        // title={`${__("settings.keyboard.save")} (${id}) ${this.stringifyKeyboardShortcut(this.state.editKeyboardShortcutData)}`}
                                                        >
                                                            <SVG ariaHidden svg={SaveIcon} />
                                                        {__("settings.keyboard.save")}
                                                    </button>
                                                </div>
                                            </>
                                        }
                                    </div>
                                    {/* <p className={stylesKeys.keyshortElement_description}>Suspendisse varius risus magna, vitae cursus quam fringilla a.</p> */}
                                </>;
                                return <li
                                        aria-hidden={!this.state.editKeyboardShortcutId || hit ? undefined : true}
                                        className={
                                            hit ?
                                                classNames(stylesKeys.keyshortElement_container)
                                            :
                                            this.state.editKeyboardShortcutId ?
                                            classNames(stylesBlocks.block_line_inactive, stylesKeys.keyshortElement_container)
                                            :
                                            classNames(stylesKeys.keyshortElement_container)
                                        }
                                    key={`key_${id}`}>
                                    {shortcutLabel}
                                    {cdesc && <span id={descriptionId} className={stylesKeys.shortcutDescription}
                                        hidden={!this.state.inlineHelp || this.state.tooltipOpen !== id}>{cdesc}</span>}
                                    {
                                    (hit ? <FocusLock
                                        disabled={false}
                                        autoFocus={true}>{frag}</FocusLock> : frag)
                                    }
                                </li>;
                            })}
                            </ul>
                            : <></>}
                            <div role="status" aria-atomic="true">
                                {!filteredShortcuts.length && <p>{__("settings.keyboard.noShortcutFound")}</p>}
                            </div>
                        </div>
                </section>
            </>
        );
    }

    private onKeyUp(ev: KeyboardEvent) {

        if (!this._keyboardSinkIsActive) {
            return;
        }

        if (DEBUG_KEYBOARD) {
            console.log("editifyKeyboardShortcut sink KEY UP:", ev.code);
        }
        if (!ev.code) {
            return;
        }
        // ev.preventDefault();

        if (ev.code.startsWith("Shift")) {
            // noop
        } else if (ev.code.startsWith("Control")) {
            // noop
        } else if (ev.code.startsWith("Meta")) {
            // noop
        } else if (ev.code.startsWith("Alt")) {
            // noop
        } else if (!ev.code.startsWith("Tab")) {
            // if (this.selectRef?.current) {
            //     this.selectRef.current.value = ev.code;
            // }

            const editKeyboardShortcutData =
                JSON.parse(JSON.stringify(this.state.editKeyboardShortcutData || {})) as TKeyboardShortcut;
            editKeyboardShortcutData.key = ev.code;

            const doc = document as TKeyboardDocument;
            editKeyboardShortcutData.shift = doc._keyModifierShift ? true : false;
            editKeyboardShortcutData.control = doc._keyModifierControl ? true : false;
            editKeyboardShortcutData.meta = doc._keyModifierMeta ? true : false;
            editKeyboardShortcutData.alt = doc._keyModifierAlt ? true : false;

            if (DEBUG_KEYBOARD) {
                if (editKeyboardShortcutData.shift !== ev.shiftKey) {
                    console.log("editifyKeyboardShortcut sink SHIFT differs?");
                }
                if (editKeyboardShortcutData.control !== ev.ctrlKey) {
                    console.log("editifyKeyboardShortcut sink CONTROL differs?");
                }
                if (editKeyboardShortcutData.meta !== ev.metaKey) {
                    console.log("editifyKeyboardShortcut sink META differs?");
                }
                if (editKeyboardShortcutData.alt !== ev.altKey) {
                    console.log("editifyKeyboardShortcut sink ALT differs?");
                }

                console.log("editifyKeyboardShortcut sink KEY:");
                console.log(JSON.stringify(editKeyboardShortcutData, null, 4));
            }

            this.setState({
                editKeyboardShortcutData,
                editAction: "capture",
            });
        }
    }

    private onClickKeyboardShortcutSave(id: TKeyboardShortcutId) {

        if (!this.state.editKeyboardShortcutData) {
            return;
        }

        // this.state.editKeyboardShortcutId === id
        const data = this.state.editKeyboardShortcutData;
        this.setState({
            editKeyboardShortcutId: undefined,
            editKeyboardShortcutData: undefined,
        });
        const obj = JSON.parse(JSON.stringify(this.props.keyboardShortcuts)) as TKeyboardShortcutsMap;
        obj[id] = data;
        this.props.setKeyboardShortcuts(obj);

        // const kstring = this.stringifyKeyboardShortcut(data);
        // this.props.toast(
        //     `${this.props.translator.translate("settings.keyboard.keyboardShortcuts")} ${kstring}`);
    }

    private onClickKeyboardShortcutEditCancel(id: TKeyboardShortcutId) {

        if (!this.state.editKeyboardShortcutId ||
            this.state.editKeyboardShortcutId !== id) {

            this.setState({
                editKeyboardShortcutId: id,
                editAction: undefined,
                editKeyboardShortcutData:
                    JSON.parse(JSON.stringify(this.props.keyboardShortcuts[id])) as TKeyboardShortcut,
            });
            return;
        }

        this.setState({
            editKeyboardShortcutId: undefined,
            editKeyboardShortcutData: undefined,
        });
    }
    // private onClickKeyboardShortcutsShow() {
    //     this.props.showKeyboardShortcuts();
    // }
    // private onClickKeyboardShortcutsReload(defaults: boolean) {
    //     this.props.reloadKeyboardShortcuts(defaults);
    // }

    private stringifyKeyboardShortcut(def: TKeyboardShortcut) {
        return textualizeKeyboardShortcut(def);
    }
    private editifyKeyboardShortcut(id: TKeyboardShortcutId, def: TKeyboardShortcut, name: string, isDuplicated: boolean) {
        const { __ } = this.props;

        const alt = <><input
            id={`idcheckbox_${id}_ALT`}
            aria-label={DETECTED_OS === "MacOS" ? "Option" : "Alt"}
            type="checkbox"
            checked={def.alt ? true : false}
            className={stylesKeys.keyshortElement_shortcut_container_edit_input}
            onChange={() => {
                const editKeyboardShortcutData =
                    JSON.parse(JSON.stringify(this.state.editKeyboardShortcutData)) as TKeyboardShortcut;
                editKeyboardShortcutData.alt = !editKeyboardShortcutData.alt;
                if (DEBUG_KEYBOARD) {
                    console.log("editifyKeyboardShortcut ALT:");
                    console.log(JSON.stringify(editKeyboardShortcutData, null, 4));
                }
                this.setState({
                    editKeyboardShortcutData,
                    editAction: "change",
                });
            }}
        />
        <label tabIndex={-1} aria-hidden
            htmlFor={`idcheckbox_${id}_ALT`}
            title={DETECTED_OS === "MacOS" ? "Option" : "Alt"}
            aria-label={DETECTED_OS === "MacOS" ? "Option" : "Alt"}
        >{DETECTED_OS === "MacOS" ? <SVG ariaHidden svg={MacOptionIcon} /> : "ALT"}</label></>;

        const shift = <><input
            id={`idcheckbox_${id}_SHIFT`}
            aria-label="Shift"
            type="checkbox"
            checked={def.shift ? true : false}
            className={stylesKeys.keyshortElement_shortcut_container_edit_input}
            onChange={() => {
                const editKeyboardShortcutData =
                    JSON.parse(JSON.stringify(this.state.editKeyboardShortcutData)) as TKeyboardShortcut;
                editKeyboardShortcutData.shift = !editKeyboardShortcutData.shift;
                if (DEBUG_KEYBOARD) {
                    console.log("editifyKeyboardShortcut SHIFT:");
                    console.log(JSON.stringify(editKeyboardShortcutData, null, 4));
                }
                this.setState({
                    editKeyboardShortcutData,
                    editAction: "change",
                });
            }}
        />
        <label tabIndex={-1} aria-hidden
            htmlFor={`idcheckbox_${id}_SHIFT`}
            title="Shift"
            aria-label="Shift"
        ><SVG ariaHidden svg={ShiftIcon} /></label></>;

        const control = <><input
            id={`idcheckbox_${id}_CTRL`}
            aria-label="Control"
            type="checkbox"
            checked={def.control ? true : false}
            className={stylesKeys.keyshortElement_shortcut_container_edit_input}
            onChange={() => {
                const editKeyboardShortcutData =
                    JSON.parse(JSON.stringify(this.state.editKeyboardShortcutData)) as TKeyboardShortcut;
                editKeyboardShortcutData.control = !editKeyboardShortcutData.control;
                if (DEBUG_KEYBOARD) {
                    console.log("editifyKeyboardShortcut CTRL:");
                    console.log(JSON.stringify(editKeyboardShortcutData, null, 4));
                }
                this.setState({
                    editKeyboardShortcutData,
                    editAction: "change",
                });
            }}
        />
        <label tabIndex={-1} aria-hidden
            htmlFor={`idcheckbox_${id}_CTRL`}
            title="Control"
            aria-label="Control"
        >CTRL</label></>;

        const meta = <><input
            id={`idcheckbox_${id}_META`}
            aria-label={DETECTED_OS === "MacOS" ? "Command" : "Meta"}
            type="checkbox"
            checked={def.meta ? true : false}
            className={stylesKeys.keyshortElement_shortcut_container_edit_input}
            onChange={() => {
                const editKeyboardShortcutData =
                    JSON.parse(JSON.stringify(this.state.editKeyboardShortcutData)) as TKeyboardShortcut;
                editKeyboardShortcutData.meta = !editKeyboardShortcutData.meta;
                if (DEBUG_KEYBOARD) {
                    console.log("editifyKeyboardShortcut META:");
                    console.log(JSON.stringify(editKeyboardShortcutData, null, 4));
                }
                this.setState({
                    editKeyboardShortcutData,
                    editAction: "change",
                });
            }}
        />
        <label tabIndex={-1} aria-hidden
            htmlFor={`idcheckbox_${id}_META`}
            title={DETECTED_OS === "MacOS" ? "Command" : "Meta"}
            aria-label={DETECTED_OS === "MacOS" ? "Command" : "Meta"}
        >{DETECTED_OS === "MacOS" ? <SVG ariaHidden svg={MacCmdIcon} /> : <SVG ariaHidden svg={WindowsIcon} />}</label></>;

        invalidateKeyboardLayoutMap({"dummy": def}).then((changed) => { if (changed) { console.log("KEYBOARD CHANGED3"); this.setState({ refresh: this.state.refresh + 1 }); /* this.forceUpdate(); */ } }).catch((_err) => { /* debug(err); */ });

        const keySelect =
        <select
            ref={this.selectRef}
            aria-label={`${__("settings.keyboard.selectKey")} (${name})`}
            onChange={(ev) => {
                const editKeyboardShortcutData =
                    JSON.parse(JSON.stringify(this.state.editKeyboardShortcutData)) as TKeyboardShortcut;
                editKeyboardShortcutData.key = ev.target.value.toString();
                if (DEBUG_KEYBOARD) {
                    console.log("editifyKeyboardShortcut select KEY:");
                    console.log(JSON.stringify(editKeyboardShortcutData, null, 4));
                }
                this.setState({
                    editKeyboardShortcutData,
                    editAction: "change",
                });
            }}
            onBlur={DEBUG_KEYBOARD ? (ev) => {
                console.log("editifyKeyboardShortcut select BLUR:", ev.target.value.toString());
            } : null}
            onFocus={DEBUG_KEYBOARD ? (ev) => {
                console.log("editifyKeyboardShortcut select FOCUS:", ev.target.value.toString());
            } : null}
            value={def.key}
            className={stylesSettings.form_group}
            id="keySelect"
        >
            {getKeyboardCodes().map((keyOption, idx) => {
                const label = applyKeyboardLayoutMap(keyOption);
                return (
                    <option
                        key={`keyOption_${idx}`}
                        value={keyOption}
                    >
                        {toUpperIfSimpleLowerCase(label)}
                    </option>
                );
            })}
        </select>;
        const keySink = <input
        className={stylesInputs.outline}
        aria-label={`${__("settings.keyboard.captureShortcut")} (${name})`}
        type="text"
        value=""
        size={1}
        onChange={(ev) => {
            // console.log("editifyKeyboardShortcut INPUT:", ev.target.value.toString());
            ev.preventDefault();
        }}
        onBlur={DEBUG_KEYBOARD ? () => {
            console.log("editifyKeyboardShortcut sink react BLUR");
        } : null}
        onFocus={DEBUG_KEYBOARD ? () => {
            console.log("editifyKeyboardShortcut sink react FOCUS");
        } : null}
        ref={(ref) => {
            if (ref && !(ref as any)._KEY_REF) {
                (ref as any)._KEY_REF = true;

                ref.addEventListener("focus", () => {

                    if (DEBUG_KEYBOARD) {
                        console.log("editifyKeyboardShortcut sink FOCUS");
                    }
                    this._keyboardSinkIsActive = true;
                });
                ref.addEventListener("blur", () => {

                    if (DEBUG_KEYBOARD) {
                        console.log("editifyKeyboardShortcut sink BLUR");
                    }
                    this._keyboardSinkIsActive = false;
                });
            }
        }}
        />;

        const keyFieldStyle: React.CSSProperties = {
            flexDirection: "column", alignItems: "start", gap: "4px", maxWidth: "12em", fontSize: "14px",
        };
        return <div style={{ border: isDuplicated ? "2px solid red" : undefined, flexWrap: "wrap", maxWidth: "100%" }}
            className={stylesKeys.keyshortElement_shortcut}>
            {shift}{control}{alt}{meta}
            <label style={keyFieldStyle}>{__("settings.keyboard.selectKey")}{keySelect}</label>
            <label style={keyFieldStyle}>{__("settings.keyboard.captureShortcut")}{keySink}</label>
        </div>;
    }
}

const mapStateToProps = (state: ILibraryRootState, _props: IBaseProps) => {
    return {
        disableKeyboardShortcutsTooltips: state.settings.disableKeyboardShortcutsTooltips,
        // disableKeyboardShortcutsTooltips: state.keyboard.disableKeyboardShortcutsTooltips,
        keyboardShortcuts: state.keyboard.shortcuts,
        locale: state.i18n.locale, // refresh
    };
};

const mapDispatchToProps = (dispatch: TDispatch, _props: IBaseProps) => {
    return {
        toggleDisableKeyboardShortcutsTooltips: (disableTooltips: boolean) => {
            dispatch(settingsActions.disableKeyboardShortcutsTooltips.build(!disableTooltips));
            dispatch(keyboardActions.disableKeyboardShortcutsTooltips.build(!disableTooltips));
        },
        setKeyboardShortcuts:
            (data: TKeyboardShortcutsMap) => dispatch(keyboardActions.setShortcuts.build(data, true)),
        showKeyboardShortcuts: () => dispatch(keyboardActions.showShortcuts.build(true)),
        reloadKeyboardShortcuts: (defaults: boolean) => dispatch(keyboardActions.reloadShortcuts.build(defaults)),
        toast: (str: string) => dispatch(toastActions.openRequest.build(ToastType.Success, str)),
    };
};

export default connect(mapStateToProps, mapDispatchToProps)(withTranslator(KeyboardSettings));
