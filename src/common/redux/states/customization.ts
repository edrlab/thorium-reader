// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { IStringMap } from "@r2-shared-js/models/metadata-multilang";
import type { ICustomizationManifest } from "readium-desktop/common/readium/customization/manifest";
import type { IOpdsPublicationView } from "readium-desktop/common/views/opds";
import type { ICommonRootState } from "./commonRootState";

export type TProfilePresentation = Pick<ICustomizationManifest, "theme" | "images" | "links">;

export type TProfileUpdateOutcome = "updated" | "unchanged" | "older" | "conflict" | "invalid" |
    "unavailable" | "timeout" | "superseded";

export interface IProfileUpdateStatus {
    id: string;
    revision: string;
    requestId: string;
    status: "checking" | "completed";
    outcome?: TProfileUpdateOutcome;
    lastChecked?: number;
    nextRetry?: number;
}

export function canCheckProfileUpdate(profile: ICustomizationProfileProvisioned): boolean {
    if (!profile?.id || !profile.revision || !Number.isFinite(profile.version) ||
        typeof profile.selfLinkUrl !== "string" || !/^https?:\/\//i.test(profile.selfLinkUrl)) return false;
    try {
        const url = new URL(profile.selfLinkUrl);
        return !url.username && !url.password;
    } catch {
        return false;
    }
}

export interface ICustomizationProfileProvisioned {
    id: string; // identifier URI from manifest
    fileName: string; // relative file from well-known folder, not an absolute file path. Allow to move well-known folder without compromise internal redux state
    version: number; // unix epoch timestamp in Millisecond
    revision: string; // Verified content identity, independent of file name and signature.
    presentation: TProfilePresentation;
    logoUrl?: string | undefined;
    title: string | IStringMap;
    description: string | IStringMap;
    opdsPublicationView: IOpdsPublicationView[];
    selfLinkUrl: string;
}

export function selectActiveProfile(state: ICommonRootState): ICustomizationProfileProvisioned | undefined {
    const { activate, provision } = state.customization;
    return provision.find((profile) => profile.id === activate.id);
}

export interface ICustomizationProfileError {
    fileName: string; // relative file from well-known folder, not an absolute file path. Allow to move well-known folder without compromise internal redux state
    error: boolean;
    timedOut?: boolean;
    message: string;
}

export type ICustomizationProfileProvisionedWithError = ICustomizationProfileProvisioned | ICustomizationProfileError;

export interface ICustomizationProfileHistory {
    id: string,
    version: number | undefined; // Last acknowledged timestamp, or undefined to suppress future welcomes.
}

export interface ICustomizationProfileActivated {
    id: string, // identifier URI from manifest // pointer to ICustomizationProfileProvisioned.id
}

export interface ICustomizationProfileWelcomeScreen {
    enable: boolean;
}

export interface ICustomizationLockInfo {
    uuid: string;
    id?: string;
    originHttpUrlOrFilePath?: string;
    fileName?: string;
    packagePath?: string;
    fileSize?: number;
}
export interface ICustomizationProfileLock {
    state: "IDLE" | "DOWNLOAD" | "COPY" | "PROVISIONING" | "ACTIVATING", // finite state machine
    lockInfo: ICustomizationLockInfo,
}
