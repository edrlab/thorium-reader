// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { Action } from "readium-desktop/common/models/redux";

export const ID = "CUSTOMIZATION_REQUEST_ACTIVATION";

export interface Payload {
    id: string;
    startup: boolean;
}

export function build(id: string, startup = false): Action<typeof ID, Payload> {
    return { type: ID, payload: { id, startup } };
}
build.toString = () => ID;
export type TAction = ReturnType<typeof build>;
