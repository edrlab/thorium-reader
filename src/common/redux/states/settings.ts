// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

export interface ISettingsState {
    enableAPIAPP: boolean; // false by default
    minimizeLibraryToTray: boolean; // false by default
    keepLibraryWindowInBackgroundOnReaderOpen: boolean; // false by default
    keepLibraryWindowInBackgroundOnReaderClose: boolean; // false by default
    oneReaderWindowPerPublication: boolean; // false by default
    disableGoogleAnalyticsTelemetry: boolean; // false by default
    disableHttpProxy: boolean; // false by default
    disableKeyboardShortcutsTooltips: boolean; // false by default
    lcpAutoDeleteExpiredPublications: boolean; // false by default
    // Runtime-only command-line override. It is intentionally excluded from persisted state.
    lcpAutoDeleteExpiredPublicationsForced: boolean; // false by default
    libraryView?: ILibraryViewSettingsState;
}

export type TLibraryViewDisplayType = "grid" | "list";

export interface ILibraryViewSortBy {
    id: string;
    desc?: boolean;
}

export interface ILibraryViewSettingsState {
    displayType?: TLibraryViewDisplayType;
    sortBy?: ILibraryViewSortBy[];
    hiddenColumns?: string[];
}

export const settingsMinimizeLibraryToTrayIsEnabled = (settings?: Partial<ISettingsState>) =>
    settings?.minimizeLibraryToTray === true;

export const settingsKeepLibraryWindowInBackgroundOnReaderOpenIsEnabled = (settings?: Partial<ISettingsState>) =>
    settings?.keepLibraryWindowInBackgroundOnReaderOpen === true;

export const settingsKeepLibraryWindowInBackgroundOnReaderCloseIsEnabled = (settings?: Partial<ISettingsState>) =>
    settings?.keepLibraryWindowInBackgroundOnReaderClose === true;

export const settingsOneReaderWindowPerPublicationIsEnabled = (settings?: Partial<ISettingsState>) =>
    settings?.oneReaderWindowPerPublication === true;

export const settingsGoogleAnalyticsTelemetryIsEnabled = (settings?: Partial<ISettingsState>) =>
    settings?.disableGoogleAnalyticsTelemetry !== true;

export const settingsHttpProxyIsEnabled = (settings?: Partial<ISettingsState>) =>
    settings?.disableHttpProxy !== true;

export const settingsKeyboardShortcutsTooltipsIsEnabled = (settings?: Partial<ISettingsState>) =>
    settings?.disableKeyboardShortcutsTooltips !== true;

export const settingsLcpAutoDeleteExpiredPublicationsIsEnabled = (settings?: Partial<ISettingsState>) =>
    settings?.lcpAutoDeleteExpiredPublications === true ||
    settings?.lcpAutoDeleteExpiredPublicationsForced === true;
