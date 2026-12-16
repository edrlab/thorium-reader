// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { Action } from "readium-desktop/common/models/redux";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";

export const ID = "CUSTOMIZATION_DELETE_PROFILE";

export type Payload = Pick<ICustomizationProfileProvisioned, "id" | "revision" | "fileName">;

export function build({ id, revision, fileName }: Payload): Action<typeof ID, Payload> {
    return { type: ID, payload: { id, revision, fileName } };
}
build.toString = () => ID; // Redux StringableActionCreator
export type TAction = ReturnType<typeof build>;
