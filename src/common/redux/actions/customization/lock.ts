// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { Action } from "readium-desktop/common/models/redux";
import type { ICustomizationLockInfo, ICustomizationProfileLock } from "readium-desktop/common/redux/states/customization";

export const ID = "CUSTOMIZATION_ACTIVATING_LOCK";

export interface Payload {
    state: "IDLE" | "DOWNLOAD" | "COPY" | "PROVISIONING" | "ACTIVATING";
    lockInfo?: ICustomizationLockInfo;
    expectedActivation?: string;
}

export function build(state: "IDLE" | "DOWNLOAD" | "COPY" | "PROVISIONING" | "ACTIVATING", lockInfo?: ICustomizationLockInfo  ): Action<typeof ID, Payload> {

    return {
        type: ID,
        payload: {
            state, lockInfo,
        },
    };
}
build.toString = () => ID; // Redux StringableActionCreator
export type TAction = ReturnType<typeof build>;

export function releaseActivation(uuid: string): TAction {
    return { type: ID, payload: { state: "IDLE", lockInfo: { uuid: "" }, expectedActivation: uuid } };
}

export function isStaleRelease(lock: ICustomizationProfileLock, action: TAction): boolean {
    const uuid = action.payload.expectedActivation;
    return uuid !== undefined && (lock.state !== "ACTIVATING" || lock.lockInfo.uuid !== uuid);
}
