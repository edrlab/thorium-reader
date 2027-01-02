// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import classNames from "classnames";
import * as React from "react";
import { connect } from "react-redux";
import { ToastType } from "readium-desktop/common/models/toast";
import { screenReaderActions, toastActions } from "readium-desktop/common/redux/actions";
import { I18nFunction } from "readium-desktop/common/services/translator";
import * as stylesAllBooks from "readium-desktop/renderer/assets/styles/components/allPublicationsPage.scss";
import * as stylesButtons from "readium-desktop/renderer/assets/styles/components/buttons.scss";
import * as stylesCatalogs from "readium-desktop/renderer/assets/styles/components/catalogs.scss";
import * as stylesGlobal from "readium-desktop/renderer/assets/styles/global.scss";
import { textualizeKeyboardShortcut } from "readium-desktop/renderer/common/keyboard";
import { TDispatch } from "readium-desktop/typings/redux";

import { keyboardShortcutsMatch } from "readium-desktop/common/keyboard";
import { _APP_NAME } from "readium-desktop/preprocessor-directives";

import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";
import {
    TranslatorProps, withTranslator,
} from "readium-desktop/renderer/common/components/hoc/translator";
import {
    ensureKeyboardListenerIsInstalled, registerKeyboardListener, setAppZoomShortcuts, unregisterKeyboardListener,
} from "readium-desktop/renderer/common/keyboard";

import LibraryHeader from "./LibraryHeader";

import { Link, matchPath } from "react-router-dom";
import * as HomeIcon from "readium-desktop/renderer/assets/icons/home-icon.svg";
import * as AvatarIcon from "readium-desktop/renderer/assets/icons/person-fill.svg";
import * as RefreshIcon from "readium-desktop/renderer/assets/icons/refresh-icon.svg";
import SVG from "readium-desktop/renderer/common/components/SVG";
import { buildOpdsBrowserRoute } from "readium-desktop/renderer/library/opds/route";
import { dispatchHistoryPush, IOpdsBrowse, IRouterLocationState, resolveRouterLocationState, routes } from "readium-desktop/renderer/library/routing";

const capitalizedAppName = _APP_NAME.charAt(0).toUpperCase() + _APP_NAME.substring(1);

// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface IBaseProps extends TranslatorProps {
    secondaryHeader?: React.ReactElement;
    catalogHeader?: React.ReactElement;
    catalogOptions?: React.ReactElement;
    feedColor?: string;
    title?: string;
    page?: string;
    mainClassName?: string;
    search?: React.ReactElement;

    // since React 16.10.0 (was not needed in 16.9.0)
    children?: React.ReactNode; // JSX.Element[] | JSX.Element
    // SEE @types/react/index.d.ts:
    // ------
    // React.Props<T> is now deprecated, which means that the `children`
    // property is not available on `P` by default, even though you can
    // always pass children as variadic arguments to `createElement`.
    // In the future, if we can define its call signature conditionally
    // on the existence of `children` in `P`, then we should remove this.
    // readonly props: Readonly<P> & Readonly<{ children?: ReactNode }>;
}
// IProps may typically extend:
// RouteComponentProps
// ReturnType<typeof mapStateToProps>
// ReturnType<typeof mapDispatchToProps>
// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface IProps extends IBaseProps, ReturnType<typeof mapDispatchToProps>, ReturnType<typeof mapStateToProps> {
}

class LibraryLayout extends React.Component<IProps, undefined> {
    private fastLinkRef: React.RefObject<HTMLAnchorElement>;
    private refToolbar: React.RefObject<HTMLAnchorElement>;

    constructor(props: IProps) {
        super(props);

        this.onKeyboardFocusMain = this.onKeyboardFocusMain.bind(this);
        this.onKeyboardFocusToolbar = this.onKeyboardFocusToolbar.bind(this);
        this.onKeyboardToggleScreenReaderOptimize = this.onKeyboardToggleScreenReaderOptimize.bind(this);

        this.fastLinkRef = React.createRef<HTMLAnchorElement>();
        this.refToolbar = React.createRef<HTMLAnchorElement>();
    }

    public componentDidMount() {
        ensureKeyboardListenerIsInstalled();
        this.registerAllKeyboardListeners();
    }

    public componentWillUnmount() {
        this.unregisterAllKeyboardListeners();
    }

    public componentDidUpdate(oldProps: IProps) {
        if (oldProps.keyboardScope !== this.props.keyboardScope ||
            !keyboardShortcutsMatch(oldProps.keyboardShortcuts, this.props.keyboardShortcuts)) {
            this.unregisterAllKeyboardListeners();
            this.registerAllKeyboardListeners();
        }
    }

    public render() {
        const { page } = this.props;
        const { __ } = this.props;

        let helmetTitle = capitalizedAppName;
        if (page) {
            helmetTitle += " - " + page;
        }
        window.document.title = helmetTitle;

        return (
            <div role="region" aria-label={__("accessibility.toolbar")}>
                <a
                    role="heading"
                    aria-level={2}
                    className={stylesGlobal.anchor_link}
                    ref={this.refToolbar}
                    id="main-toolbar"
                    title={__("accessibility.toolbar")}
                    aria-label={__("accessibility.toolbar")}
                    tabIndex={-1}
                >
                    {__("accessibility.toolbar")}
                </a>
                <div style={{display: "flex"}}>
                    <LibraryHeader />
                    <main
                        id="main"
                        aria-label={__("accessibility.mainContent")}
                        className={classNames(stylesGlobal.main, this.props.mainClassName)}
                    >
                        {this.props.secondaryHeader}
                        {(page === __("opds.breadcrumbRoot")) ?
                            <div className={stylesCatalogs.opds_header} data-color={this.props.feedColor}>
                                <h1 className={stylesAllBooks.allBooks_header} style={{ overflowWrap: "anywhere", minWidth: 0 }}>{this.props.title || "-"}</h1>
                                {this.props.catalogHeader ?
                                    <div className={stylesCatalogs.opds_header_actions}>
                                        {
                                            !this.props.catalogOptions && this.home()
                                        }
                                        {
                                            this.props.catalogOptions || this.bookshelf()
                                        }
                                        {
                                            this.props.catalogOptions ? <></> : this.refresh()
                                        }
                                    </div>
                                    : <></>
                                }
                            </div>

                            : <></>
                        }
                        {this.props.catalogHeader ?
                        <div className={stylesCatalogs.catalog_breadcrumbSearch_Wrapper} data-color={this.props.feedColor}>
                            { this.props.catalogHeader }
                            { this.props.search? this.props.search : <></> }
                        </div>
                        : <></>}
                        <a
                            role="heading"
                            aria-level={2}
                            className={stylesGlobal.anchor_link}
                            ref={this.fastLinkRef}
                            id="main-content"
                            title={__("accessibility.mainContent")}
                            aria-label={__("accessibility.mainContent")}
                            tabIndex={-1}
                        >
                            {__("accessibility.mainContent")}
                        </a>
                        { this.props.children }
                    </main>
                </div>
            </div>
        );
    }

    private registerAllKeyboardListeners() {
        setAppZoomShortcuts(this.props.keyboardShortcuts, this.props.keyboardScope);
        registerKeyboardListener(
            true, // listen for key up (not key down)
            this.props.keyboardShortcuts.FocusMain,
            this.onKeyboardFocusMain);

        registerKeyboardListener(
            true, // listen for key up (not key down)
            this.props.keyboardShortcuts.FocusToolbar,
            this.onKeyboardFocusToolbar);

        registerKeyboardListener(
            true, // listen for key up (not key down)
            this.props.keyboardShortcuts.ToggleScreenReaderOptimize,
            this.onKeyboardToggleScreenReaderOptimize);
    }

    private unregisterAllKeyboardListeners() {
        setAppZoomShortcuts();
        unregisterKeyboardListener(this.onKeyboardFocusMain);
        unregisterKeyboardListener(this.onKeyboardFocusToolbar);
        unregisterKeyboardListener(this.onKeyboardToggleScreenReaderOptimize);
    }

    private onKeyboardFocusMain = () => {
        if (this.fastLinkRef?.current) {
            this.fastLinkRef.current.focus();
        }
    };
    private onKeyboardFocusToolbar = () => {
        if (this.refToolbar?.current) {
            this.refToolbar.current.focus();
        }
    };
    private onKeyboardToggleScreenReaderOptimize = () => {
        const keyboardShortcutScreenReader = textualizeKeyboardShortcut(this.props.keyboardShortcuts.ToggleScreenReaderOptimize);
        this.props.toggleScreenReader(this.props.screenReaderActivate, keyboardShortcutScreenReader, this.props.__);
    };

    private linkState = (): IRouterLocationState =>
        resolveRouterLocationState(this.props.location.state, this.props.libraryView?.displayType);

    private bookshelf = () => {
        const { bookshelf } = this.props.headerLinks;

        let bookshelfComponent = <></>;
        if (bookshelf) {

            const { __ } = this.props;

            const param = matchPath<keyof IOpdsBrowse, string>(
                routes["/opds/browse"].path,
                this.props.location.pathname,
            ).params;

            const lvl = parseInt(param.level, 10);

            const route = buildOpdsBrowserRoute(
                param.opdsId,
                __("opds.shelf"),
                bookshelf,
                lvl === 1 ? 3 : (lvl + 1),
            );

            bookshelfComponent = (
                <Link
                    to={{
                        ...this.props.location,
                        pathname: route,
                    }}
                    style={{ width: "20px", height: "20px"}}
                    state={this.linkState()}
                    className={stylesButtons.button_secondary_blue}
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
                >
                    <SVG svg={AvatarIcon} title={__("opds.shelf")} />
                    <p>{__("opds.shelf")}</p>
                </Link>
            );
        }

        return bookshelfComponent;
    };

    private home = () => {
        const { start } = this.props.headerLinks;

        let homeComponent = <></>;
        if (start) {

            const { __ } = this.props;

            const param = matchPath<keyof IOpdsBrowse, string>(
                routes["/opds/browse"].path,
                this.props.location.pathname,
            ).params;

            const home = this.props.breadcrumb[1];

            const route = buildOpdsBrowserRoute(
                param.opdsId,
                home.name || "",
                start,
                1,
            );

            homeComponent = (
                <Link
                    to={{
                        ...this.props.location,
                        pathname: route,
                    }}
                    style={{ width: "20px", height: "20px" }}
                    state={this.linkState()}
                    className={stylesButtons.button_secondary_blue}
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
                >
                    <SVG svg={HomeIcon} title={__("header.homeTitle")} />
                    <p>{__("header.homeTitle")}</p>
                </Link>
            );
        }

        return homeComponent;
    };

    private refresh = () => {
        const { self } = this.props.headerLinks;
        const { __ } = this.props;

        let pathname = this.props.location.pathname;
        if (self) {
            const param = matchPath<keyof IOpdsBrowse, string>(
                routes["/opds/browse"].path,
                pathname,
            ).params;
            const lvl = parseInt(param.level, 10);
            const i = (lvl > 1) ? (lvl - 1) : lvl;
            pathname = buildOpdsBrowserRoute(param.opdsId, this.props.breadcrumb[i]?.name, self, lvl);
        }

        return (
            <button
                type="button"
                className={classNames(stylesButtons.button_nav_tertiary, stylesButtons.button_refresh)}
                aria-label={__("header.refreshTitle")}
                onClick={() => this.props.historyPush({ ...this.props.location, pathname }, this.linkState())}
            >
                <SVG ariaHidden svg={RefreshIcon} />
            </button>
        );
    };
}

const mapStateToProps = (state: ILibraryRootState, _props: IBaseProps) => ({
    // dialogOpen: state.dialog.open, // unused ?
    keyboardShortcuts: state.keyboard.shortcuts,
    keyboardScope: state.router.location.pathname.startsWith("/opds") ? "catalogs" as const : "bookshelf" as const,
    location: state.router.location,
    headerLinks: state.opds.browser.header,
    breadcrumb: state.opds.browser.breadcrumb,
    locale: state.i18n.locale, // refresh
    libraryView: state.settings.libraryView,
    screenReaderActivate: state.screenReader.activate,
    screenReaderDenied: state.screenReader.denied,
});

const mapDispatchToProps = (dispatch: TDispatch, _props: IBaseProps) => {
    return {
        historyPush: dispatchHistoryPush(dispatch),
        toggleScreenReader: (screenReaderActivate: boolean, _keyboard: string, __: I18nFunction) => {
            dispatch(screenReaderActions.save.build(!screenReaderActivate));
            dispatch(toastActions.openRequest.build(ToastType.Success, __("settings.screenReaderActivate.invite") + ` (${!screenReaderActivate ? __("app.session.exit.askBox.button.yes") : __("app.session.exit.askBox.button.no")})`));
        },
    };
};

export default connect(mapStateToProps, mapDispatchToProps)(withTranslator(LibraryLayout));
