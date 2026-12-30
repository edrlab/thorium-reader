// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { ActionWithDestination } from "readium-desktop/common/models/sync";
import type { AnnotationSaveResult } from "readium-desktop/common/redux/states/renderer/annotation";

export const ID = "READER_NOTE_INSERT_RESULT";

export type Outcome = AnnotationSaveResult["outcome"];

type Payload =
    | ({ uuid: string; attemptId: string } & AnnotationSaveResult)
    | { uuid: string; attemptId?: never; outcome: "inserted" | "failed" }; // Bookmark

export function build(identifier: string, payload: Payload): ActionWithDestination<typeof ID, Payload> {
    return { type: ID, destination: { identifier }, payload };
}
build.toString = () => ID;
export type TAction = ReturnType<typeof build>;
