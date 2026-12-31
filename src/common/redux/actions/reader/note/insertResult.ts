// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { ActionWithDestination } from "readium-desktop/common/models/sync";

export const ID = "READER_NOTE_INSERT_RESULT";

export function build(identifier: string, uuid: string, inserted: boolean):
    ActionWithDestination<typeof ID, { uuid: string; inserted: boolean }> {
    return { type: ID, destination: { identifier }, payload: { uuid, inserted } };
}
build.toString = () => ID;
export type TAction = ReturnType<typeof build>;
