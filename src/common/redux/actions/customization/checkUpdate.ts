// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { Action } from "readium-desktop/common/models/redux";

export const ID = "CUSTOMIZATION_CHECK_UPDATE";

export function build(id: string, revision: string): Action<typeof ID, { id: string; revision: string }> {
    return { type: ID, payload: { id, revision } };
}
build.toString = () => ID;
export type TAction = ReturnType<typeof build>;
