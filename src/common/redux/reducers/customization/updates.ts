// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { Reducer } from "redux";
import { customizationActions } from "../../actions";
import type { IProfileUpdateStatus } from "../../states/customization";

function updates(
    state: IProfileUpdateStatus[] = [],
    action: customizationActions.updateStatus.TAction | customizationActions.provisioning.TAction | customizationActions.activating.TAction,
): IProfileUpdateStatus[] {
    switch (action.type) {
        case customizationActions.provisioning.ID: {
            const remaining = state.filter((status) => action.payload.provsionedPackages.some(
                (profile) => profile.id === status.id && profile.revision === status.revision));
            return remaining.length === state.length ? state : remaining;
        }
        case customizationActions.activating.ID:
            if (!state.some((item) => item.nextRetry && item.id !== action.payload.id)) return state;
            return state.map((item) => item.nextRetry && item.id !== action.payload.id ? { ...item, nextRetry: undefined } : item);
        case customizationActions.updateStatus.ID: {
            const status = action.payload;
            const prior = state.find((item) => item.id === status.id);
            // Promotion has already removed the previous revision's status.
            if (status.status === "completed" && (prior ? prior.requestId !== status.requestId : status.outcome !== "updated")) {
                return state;
            }
            const others = state.filter((item) => item.id !== status.id);
            return status.outcome === "superseded" ? others : [...others, status];
        }
        default:
            return state;
    }
}

export const customizationPackageUpdatesReducer = updates as Reducer<IProfileUpdateStatus[]>;
