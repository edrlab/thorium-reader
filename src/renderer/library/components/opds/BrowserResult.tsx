// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as stylesCatalogs from "readium-desktop/renderer/assets/styles/components/catalogs.scss";
import * as stylesColumns from "readium-desktop/renderer/assets/styles/components/columns.scss";
import * as stylesGlobal from "readium-desktop/renderer/assets/styles/global.scss";

import * as React from "react";
import { VisuallyHidden } from "react-aria-components";
import { connect } from "react-redux";
import { ILibraryRootState } from "readium-desktop/common/redux/states/renderer/libraryRootState";
import {
    TranslatorProps, withTranslator,
} from "readium-desktop/renderer/common/components/hoc/translator";
import Loader from "readium-desktop/renderer/common/components/Loader";
import { apiState } from "readium-desktop/renderer/common/redux/api/api";
import { BROWSE_OPDS_API_REQUEST_ID } from "readium-desktop/renderer/library/opds/constants";
// import { DisplayType, IRouterLocationState } from "readium-desktop/renderer/library/routing";

import PublicationCard from "../publication/PublicationCard";
// import { ListView } from "../utils/ListView";
import { parseOpdsBrowserRoute } from "readium-desktop/renderer/library/opds/route";
import { ContentType, parseContentType } from "readium-desktop/utils/contentType";
import Slider from "../utils/Slider";
import { AuthenticationForm } from "./AuthenticationForm";
import Entry from "./Entry";
import EntryList from "./EntryList";
import EntryPublicationList from "./EntryPublicationList";
import { ExternalAuthentication } from "./ExternalAuthentication";
import MessageOpdBrowserResult from "./MessageOpdBrowserResult";

// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface IBaseProps extends TranslatorProps {
}
// IProps may typically extend:
// RouteComponentProps
// ReturnType<typeof mapStateToProps>
// ReturnType<typeof mapDispatchToProps>
// eslint-disable-next-line @typescript-eslint/no-empty-interface
interface IProps extends IBaseProps, ReturnType<typeof mapStateToProps> {
}

export class BrowserResult extends React.Component<IProps, undefined> {

    public render(): React.ReactElement<{}> {
        const { __, browserData } = this.props;
        let status: string = __("accessibility.loading");
        const message = (title: string, detail?: string) => {
            status = [title, detail].filter(Boolean).join(". ");
            return <MessageOpdBrowserResult title={title} message={detail} />;
        };
        let content = (<Loader announce={false} />);

        if (!navigator.onLine) {
            content = (
                message(__("opds.network.noInternet"), __("opds.network.noInternetMessage"))
            );
        } else if (browserData?.error) { // reject in opds api // network don't reject now
            content = (
                message(__("opds.network.reject"), browserData.errorMessage.message)
            );
        } else if (browserData?.result) {
            const browserResult = browserData.result;

            if (browserResult.data?.opds?.auth?.credentialsUrl) {
                status = browserResult.data.opds.title || __("catalog.opds.auth.login");
                content = browserResult.data.opds.auth.external
                    ? <ExternalAuthentication auth={browserResult.data.opds.auth} __={__}
                        catalogIdentifier={browserResult.isSuccess ? parseOpdsBrowserRoute(this.props.location.pathname)?.rootFeedIdentifier : undefined} />
                    : <AuthenticationForm auth={browserResult.data.opds.auth} __={__} />;
            } else if (browserResult?.data?.problemDetails) {
                const { data: { problemDetails: {
                    type,
                    title,
                    status,
                    // detail,
                    // instance,
                } } } = browserResult;

                content = (
                    message(__("opds.network.reject"), `(http ${status}) ${title || type}`)
                );

            } else if (
                browserResult.isSuccess &&
                parseContentType(browserResult.contentType) === ContentType.Html
            ) {
                // The route saga hands Web Catalogs off to the system browser.
                content = (<Loader announce={false} />);
            } else if (
                browserResult.isSuccess
                || (browserResult.isFailure && browserResult.statusCode === 401 && browserResult?.data?.opds?.auth)
            ) {

                const { data: { opds } } = browserResult;
                const hasEntries = !!(opds.navigation?.length || opds.publications?.length
                    || opds.groups?.some(group => group.navigation?.length || group.publications?.length));
                status = hasEntries ? "" : __("opds.empty");

                if (!hasEntries) {
                    content = message(__("opds.empty"));
                } else if (opds.navigation &&
                    !opds.publications &&
                    !opds.groups) {

                    content = (
                        <EntryList entries={opds.navigation} variant="list" />
                    );
                } else if (opds.publications &&
                    !opds.navigation &&
                    !opds.groups) {

                    const facetsRender = opds.facets?.map((facet, facetId) => {
                        const headingId = facet.title?.trim() ? `opds-facet-${facetId}` : undefined;
                        return <section key={`facet-${facetId}`} aria-labelledby={headingId}>
                            {headingId && <div className={stylesGlobal.heading}>
                                <h2 id={headingId}>{facet.title}</h2>
                            </div>}
                            <EntryList entries={facet.links}></EntryList>
                        </section>;
                    });

                    content = (
                        <>
                            <div className={Array.isArray(facetsRender) ? stylesColumns.row : ""}>
                                {
                                    Array.isArray(facetsRender) ?
                                        <div className={stylesColumns.col_filter}>
                                            {facetsRender}
                                        </div>
                                    :
                                        <></>
                                }
                                <div className={Array.isArray(facetsRender) ? stylesColumns.col : ""}>
                                    <EntryPublicationList
                                        opdsPublicationView={opds.publications}
                                        links={opds.links}
                                        pageInfo={opds.metadata}
                                    />
                                </div>
                            </div>
                        </>
                    );
                } else {
                    content = (
                        <>
                            {
                                opds.navigation ?
                                <EntryList entries={opds.navigation} />
                                : <></>
                            }

                            {
                                opds.publications ?
                                <EntryPublicationList
                                    opdsPublicationView={opds.publications}
                                    links={opds.links}
                                    pageInfo={opds.metadata}
                                />
                                : <></>
                            }

                            {
                                opds.groups?.map((group, i) => {
                                    const title = group.title?.trim() || group.selfLink?.title?.trim() || group.selfLink?.url;
                                    const headingId = title && (group.publications?.length || group.navigation?.length)
                                        ? `opds-group-${i}` : undefined;
                                    return <section key={i} aria-labelledby={headingId}>
                                        {headingId &&
                                            <h2 id={headingId} className={stylesGlobal.heading_link}>
                                                {group.selfLink ?
                                                    <Entry level={this.props.level} entry={{ ...group.selfLink, title }} />
                                                    : title}
                                            </h2>}
                                        {
                                            group.navigation ?
                                            <EntryList entries={group.navigation} />
                                            : <></>
                                        }
                                        {
                                            group.publications?.length > 0 ?
                                                    <Slider
                                                        resetSliderPosition={false}
                                                        content={group.publications.map((pub) =>
                                                            <PublicationCard
                                                                key={`opds-group-${i}-${pub.workIdentifier}`}
                                                                publicationViewMaybeOpds={pub}
                                                                isOpds={true}
                                                            />,
                                                        )}
                                                    />
                                                : <></>
                                        }
                                    </section>;
                                })
                            }
                        </>
                    );
                }
            } else if (browserResult.isTimeout) {
                content = (
                    message(__("opds.network.timeout"))
                );
            } else {
                content = (
                    message(__("opds.network.error"), `${browserResult.statusCode ? `${browserResult.statusCode} : ` : ""}${browserResult.statusMessage || ""}`)
                );
            }
        }

        return <div className={stylesCatalogs.opds_browserResults} id="opds_browserResults">
            <VisuallyHidden><span role="status" aria-atomic="true">{status}</span></VisuallyHidden>
            {content}
        </div>;
    }
}

const mapStateToProps = (state: ILibraryRootState, _props: IBaseProps) => {

    const apiBrowseData = apiState(state)(BROWSE_OPDS_API_REQUEST_ID)("httpbrowser/browse");
    return {
        browserData: apiBrowseData?.data,
        location: state.router.location,
        level: state.opds.browser.breadcrumb.length + 1,
        locale: state.i18n.locale, // refresh
    };
};

export default connect(mapStateToProps, undefined)(withTranslator(BrowserResult));
