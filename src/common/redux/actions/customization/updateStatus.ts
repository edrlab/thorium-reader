// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { Action } from "readium-desktop/common/models/redux";
import type { IProfileUpdateStatus } from "../../states/customization";

export const ID = "CUSTOMIZATION_UPDATE_STATUS";

export function build(payload: IProfileUpdateStatus): Action<typeof ID, IProfileUpdateStatus> {
    return { type: ID, payload };
}
build.toString = () => ID;
export type TAction = ReturnType<typeof build>;
