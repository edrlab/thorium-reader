// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { IAnnotationDraft, IAnnotationFields } from "readium-desktop/common/redux/states/renderer/annotation";
import { uuidv4 } from "readium-desktop/utils/uuid";

export const STARTED = "READER_ANNOTATION_STARTED";
export const DRAFT_CHANGED = "READER_ANNOTATION_DRAFT_CHANGED";
export const CANCELLED = "READER_ANNOTATION_CANCELLED";
export const SAVE_REQUESTED = "READER_ANNOTATION_SAVE_REQUESTED";
export const SAVE_SUCCEEDED = "READER_ANNOTATION_SAVE_SUCCEEDED";
export const SAVE_FAILED = "READER_ANNOTATION_SAVE_FAILED";

export const started = (draft: IAnnotationDraft, quick: boolean) => ({
    type: STARTED, payload: { draft, noteUuid: quick ? uuidv4() : undefined },
} as const);

export const draftChanged = (transactionId: string, fields: Partial<IAnnotationFields>) => ({
    type: DRAFT_CHANGED, payload: { transactionId, fields },
} as const);

export const cancelled = (transactionId: string) => ({
    type: CANCELLED, payload: { transactionId },
} as const);

export const saveRequested = (transactionId: string, fields: IAnnotationFields) => ({
    type: SAVE_REQUESTED, payload: { transactionId, fields, noteUuid: uuidv4() },
} as const);

export const saveSucceeded = (transactionId: string, noteUuid: string) => ({
    type: SAVE_SUCCEEDED, payload: { transactionId, noteUuid },
} as const);

export const saveFailed = (transactionId: string, noteUuid: string, reason: "failed" | "unconfirmed") => ({
    type: SAVE_FAILED, payload: { transactionId, noteUuid, reason },
} as const);

export type TransactionAction = ReturnType<typeof started | typeof draftChanged | typeof cancelled
    | typeof saveRequested | typeof saveSucceeded | typeof saveFailed>;
