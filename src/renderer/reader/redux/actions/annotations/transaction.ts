// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { AnnotationSaveFailure, IAnnotationDraft, IAnnotationFields } from "readium-desktop/common/redux/states/renderer/annotation";
import { uuidv4 } from "readium-desktop/utils/uuid";

export const STARTED = "READER_ANNOTATION_STARTED";
export const DRAFT_CHANGED = "READER_ANNOTATION_DRAFT_CHANGED";
export const CANCELLED = "READER_ANNOTATION_CANCELLED";
export const SAVE_REQUESTED = "READER_ANNOTATION_SAVE_REQUESTED";
export const SAVE_SUCCEEDED = "READER_ANNOTATION_SAVE_SUCCEEDED";
export const SAVE_FAILED = "READER_ANNOTATION_SAVE_FAILED";
export const RETRY_REQUESTED = "READER_ANNOTATION_RETRY_REQUESTED";
export const DISCARDED = "READER_ANNOTATION_DISCARDED";

export const started = (draft: IAnnotationDraft, quick: boolean) => ({
    type: STARTED, payload: { draft, submission: quick ? { noteUuid: uuidv4(), attemptId: uuidv4() } : undefined },
} as const);

export const draftChanged = (transactionId: string, fields: Partial<IAnnotationFields>) => ({
    type: DRAFT_CHANGED, payload: { transactionId, fields },
} as const);

export const cancelled = (transactionId: string) => ({
    type: CANCELLED, payload: { transactionId },
} as const);

export const saveRequested = (transactionId: string, fields: IAnnotationFields) => ({
    type: SAVE_REQUESTED, payload: { transactionId, fields, noteUuid: uuidv4(), attemptId: uuidv4() },
} as const);

export const saveSucceeded = (transactionId: string, noteUuid: string, attemptId: string) => ({
    type: SAVE_SUCCEEDED, payload: { transactionId, noteUuid, attemptId },
} as const);

export const saveFailed = (transactionId: string, noteUuid: string, attemptId: string, reason: AnnotationSaveFailure) => ({
    type: SAVE_FAILED, payload: { transactionId, noteUuid, attemptId, reason },
} as const);

export const retryRequested = (transactionId: string, attemptId: string) => ({
    type: RETRY_REQUESTED, payload: { transactionId, attemptId, nextAttemptId: uuidv4() },
} as const);

export const discarded = (transactionId: string, attemptId: string) => ({
    type: DISCARDED, payload: { transactionId, attemptId },
} as const);

export type TransactionAction = ReturnType<typeof started | typeof draftChanged | typeof cancelled
    | typeof saveRequested | typeof saveSucceeded | typeof saveFailed | typeof retryRequested | typeof discarded>;
