// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { IStringMap } from "@r2-shared-js/models/metadata-multilang";

import { OPDSAvailabilityEnum } from "@r2-opds-js/opds/opds2/opds2-availability";
import { OPDSCurrencyEnum } from "@r2-opds-js/opds/opds2/opds2-price";

import { Identifiable } from "../models/identifiable";
import type { TOpdsFeedColor } from "../models/opds";

// import { JsonMap } from "readium-desktop/typings/json";

export const OPDS_OPEN_SEARCH_DATA_SEPARATOR = "^$%*£@";

export interface IOpdsFeedView extends Identifiable {
    title: string;
    url: string;
    authenticationUrl?: string;
    favorite?: boolean;
    color: TOpdsFeedColor;
    icon?: string;
}

export interface IOpdsCoverView {
    coverLinks: IOpdsLinkView[];
    thumbnailLinks: IOpdsLinkView[];
}

export const OPDS_NAVIGATION_REQUEST_PREFIX = "opds-navigation:";

export interface IOpdsPublicationView {
    baseUrl: string;
    profileSource?: { id: string; revision: string };
    // r2OpdsPublicationJson?: JsonMap;
    // Legacy Base64 data blobs
    // r2OpdsPublicationBase64?: string;

    // see PublicationView (polymorphic NormalOrOpdsPublicationView / publicationViewMaybeOpds)
    // documentTitle vs. publicationTitle
    documentTitle: string;

    // authorsLangString: (string | IStringMap)[]; // convertMultiLangStringToLangString()
    // publishersLangString?: (string | IStringMap)[]; // convertMultiLangStringToLangString()
    authorsLangString: IOpdsContributorView[];
    publishersLangString?: IOpdsContributorView[];

    workIdentifier?: string;
    description?: string;
    numberOfPages: number;
    tags?: IOpdsTagView[];
    languages?: string[];
    publishedAt?: string; // ISO8601
    entryLinks?: IOpdsLinkView[];
    catalogLinkView: IOpdsLinkView[];
    buyLinks?: IOpdsLinkView[];
    borrowLinks?: IOpdsLinkView[];
    subscribeLinks?: IOpdsLinkView[];
    sampleOrPreviewLinks?: IOpdsLinkView[];
    openAccessLinks?: IOpdsLinkView[];
    revokeLoanLinks?: IOpdsLinkView[];
    cover?: IOpdsCoverView;

    duration?: number;
    nbOfTracks?: number;

    a11y_exemption?: string[];
    a11y_accessMode?: string[];
    a11y_accessibilityFeature?: string[];
    a11y_accessibilityHazard?: string[];

    a11y_certifiedBy?: string[];
    a11y_certifierCredential?: string[];
    a11y_certifierReport?: string[];
    a11y_conformsTo?: string[];

    a11y_accessModeSufficient?: (string[])[];

    a11y_accessibilitySummary?: string | IStringMap; // convertMultiLangStringToLangString()

    opdsPublicationStringified?: string;
    selfLink?: IOpdsLinkView;
    progressionLink?: IOpdsLinkView;
}

export interface IOpdsNavigationLinkView {
    title: string;
    subtitle?: string;
    url: string;
    numberOfItems?: number;
    properties?: IOPDSPropertiesView;
    active?: boolean;
}

export interface IOpdsFeedMetadataView {
    numberOfItems?: number;
    itemsPerPage?: number;
    currentPage?: number;
}

export interface IOpdsResultView {
    // Preserve the parsed document kind when a server uses a feed media type for a publication.
    isPublication?: boolean;
    title: string;
    metadata?: IOpdsFeedMetadataView;
    navigation?: IOpdsNavigationLinkView[];
    publications?: IOpdsPublicationView[];
    links?: IOpdsNavigationLink;
    facets?: IOpdsFacetView[];
    groups?: IOpdsGroupView[];
    auth?: IOpdsAuthView;
    catalogs?: IOpdsPublicationView[];
}

export interface IOpdsGroupView {
    title: string;
    navigation?: IOpdsNavigationLinkView[];
    publications?: IOpdsPublicationView[];
    selfLink?: IOpdsNavigationLinkView;
}

export interface IOpdsFacetView {
    title: string;
    links: IOpdsNavigationLinkView[];
}

export type TInlineOpdsAuthenticationType = "http://opds-spec.org/auth/basic"
    | "http://opds-spec.org/auth/digest"
    | "http://opds-spec.org/auth/local" | "http://opds-spec.org/auth/oauth/password"
    | "http://opds-spec.org/auth/oauth/password/apiapp";

export type TExternalOpdsAuthenticationType = "http://opds-spec.org/auth/oauth/implicit"
    | "http://opds-spec.org/auth/oauth/authorization-code-pkce";

export interface IOpdsAuthView {
    external?: boolean;
    authenticationType?: TInlineOpdsAuthenticationType | TExternalOpdsAuthenticationType;
    authenticationId?: string;
    credentialsUrl?: string;
    registerUrl?: string;
    helpUrls?: string[];
    logoImageUrl: string;

    labelLogin: string;
    labelPassword: string;

    oauthUrl: string;
    oauthRefreshUrl: string;
}

export interface IOpdsAuthenticationLinkView {
    url: string;
    type?: string;
    title?: string;
}

export interface IOPDSPropertiesView {
    cancellable?: boolean;
    authenticate?: IOpdsAuthenticationLinkView;
    indirectAcquisitionTypes?: { top: string, child: string | undefined} | undefined;
    numberOfItems?: number | undefined;
    priceValue?: number | undefined;
    priceCurrency?: OPDSCurrencyEnum | undefined;
    holdTotal?: number | undefined;
    holdPosition?: number | undefined;
    copyTotal?: number | undefined;
    copyAvailable?: number | undefined;
    availabilityState?: OPDSAvailabilityEnum | undefined;
    availabilitySince?: string | undefined;
    availabilityUntil?: string | undefined;
    lcpHashedPassphrase?: string | undefined;
}

export interface IOpdsBaseLinkView {
    link: IOpdsLinkView[];
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface IOpdsTagView extends IOpdsBaseLinkView {
    name: string;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface IOpdsContributorView extends IOpdsBaseLinkView {
    nameLangString: string | IStringMap;
}

export interface IOpdsLinkView {
    url: string;
    profileAssetDigest?: string;
    title?: string | undefined;
    type?: string | undefined;
    // length?: number | undefined;
    // hash?: string | undefined;
    properties?: IOPDSPropertiesView;
    rel?: string;

    localBookshelfPublicationId?: string | undefined;
}

export interface IOpdsNavigationLink {
    custom?: IOpdsLinkView[];
    wishlist?: IOpdsLinkView[];
    history?: IOpdsLinkView[];
    profile?: IOpdsLinkView[];
    authenticate?: IOpdsLinkView[];
    authenticationDocument?: IOpdsLinkView[];
    next: IOpdsLinkView[];
    previous: IOpdsLinkView[];
    first: IOpdsLinkView[];
    last: IOpdsLinkView[];
    start: IOpdsLinkView[];
    up: IOpdsLinkView[];
    search: IOpdsLinkView[];
    bookshelf: IOpdsLinkView[];
    text: IOpdsLinkView[];
    self: IOpdsLinkView[];
}
