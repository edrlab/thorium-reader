// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { Reducer } from "redux";
import type { IAnnotationEditorState } from "readium-desktop/common/redux/states/renderer/annotation";
import { readerLocalActionAnnotations as annotations } from "../actions";

function reduceAnnotation(
    state: IAnnotationEditorState = { pendingSaves: {}, failedSaves: {} },
    action: annotations.TransactionAction,
): IAnnotationEditorState {
    const { draft, pendingSaves, failedSaves } = state;
    switch (action.type) {
        case annotations.STARTED: {
            const { draft: next, submission } = action.payload;
            if (draft || pendingSaves[next.transactionId] || failedSaves[next.transactionId]) return state;
            // Quick Annotation goes straight to pending without mounting the editor.
            return submission ?
                { ...state, pendingSaves: { ...pendingSaves, [next.transactionId]: { draft: next, ...submission } } } :
                { ...state, draft: next };
        }
        case annotations.DRAFT_CHANGED:
            if (draft?.transactionId !== action.payload.transactionId) return state;
            return { ...state, draft: { ...draft, fields: { ...draft.fields, ...action.payload.fields } } };
        case annotations.CANCELLED:
            return draft?.transactionId === action.payload.transactionId ? { pendingSaves, failedSaves } : state;
        case annotations.SAVE_REQUESTED: {
            const { transactionId, fields, noteUuid, attemptId } = action.payload;
            if (draft?.transactionId !== transactionId) return state;
            const submission = { draft: { ...draft, fields }, noteUuid, attemptId };
            return { pendingSaves: { ...pendingSaves, [transactionId]: submission }, failedSaves };
        }
        case annotations.SAVE_SUCCEEDED:
        case annotations.SAVE_FAILED: {
            const { transactionId, noteUuid, attemptId } = action.payload;
            const pending = pendingSaves[transactionId];
            if (!pending || pending.noteUuid !== noteUuid || pending.attemptId !== attemptId) return state;
            const remaining = { ...pendingSaves };
            delete remaining[transactionId];
            if (action.type === annotations.SAVE_SUCCEEDED) return { ...state, pendingSaves: remaining };
            const failed = { ...pending, reason: action.payload.reason };
            return { ...state, pendingSaves: remaining, failedSaves: { ...failedSaves, [transactionId]: failed } };
        }
        case annotations.RETRY_REQUESTED:
        case annotations.DISCARDED: {
            const { transactionId, attemptId } = action.payload;
            const failed = failedSaves[transactionId];
            if (!failed || failed.attemptId !== attemptId) return state;
            const remaining = { ...failedSaves };
            delete remaining[transactionId];
            if (action.type === annotations.DISCARDED) return { ...state, failedSaves: remaining };
            const retry = { draft: failed.draft, noteUuid: failed.noteUuid, attemptId: action.payload.nextAttemptId };
            return { ...state, failedSaves: remaining, pendingSaves: { ...pendingSaves, [transactionId]: retry } };
        }
        default:
            return state;
    }
}

export const annotationReducer = reduceAnnotation as Reducer<IAnnotationEditorState>;
