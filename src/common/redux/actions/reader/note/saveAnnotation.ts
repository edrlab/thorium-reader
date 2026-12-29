// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { ActionWithReaderPublicationIdentifierDestination } from "readium-desktop/common/models/sync";
import type { INoteState } from "readium-desktop/common/redux/states/renderer/note";

// Reader to main only. Other windows receive the stored note via addUpdate.
export const ID = "READER_NOTE_SAVE_ANNOTATION";

export function build(publicationIdentifier: string, note: INoteState, attemptId: string, retry: boolean):
    ActionWithReaderPublicationIdentifierDestination<typeof ID, { note: INoteState; attemptId: string; retry: boolean }> {
    return { type: ID, destination: { publicationIdentifier }, payload: { note, attemptId, retry } };
}
build.toString = () => ID;
export type TAction = ReturnType<typeof build>;
