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
    state: IAnnotationEditorState = { pendingSaves: {} },
    action: annotations.TransactionAction,
): IAnnotationEditorState {
    const { draft, pendingSaves } = state;
    switch (action.type) {
        case annotations.STARTED: {
            const { draft: next, noteUuid } = action.payload;
            if (draft || pendingSaves[next.transactionId]) return state;
            // Quick Annotation goes straight to pending without mounting the editor.
            return noteUuid ?
                { pendingSaves: { ...pendingSaves, [next.transactionId]: { draft: next, noteUuid } } } :
                { ...state, draft: next };
        }
        case annotations.DRAFT_CHANGED:
            if (draft?.transactionId !== action.payload.transactionId) return state;
            return { ...state, draft: { ...draft, fields: { ...draft.fields, ...action.payload.fields } } };
        case annotations.CANCELLED:
            return draft?.transactionId === action.payload.transactionId ? { pendingSaves } : state;
        case annotations.SAVE_REQUESTED: {
            const { transactionId, fields, noteUuid } = action.payload;
            if (draft?.transactionId !== transactionId) return state;
            const submission = { draft: { ...draft, fields }, noteUuid };
            return { pendingSaves: { ...pendingSaves, [transactionId]: submission } };
        }
        case annotations.SAVE_SUCCEEDED:
        case annotations.SAVE_FAILED: {
            const { transactionId, noteUuid } = action.payload;
            if (pendingSaves[transactionId]?.noteUuid !== noteUuid) return state;
            const remaining = { ...pendingSaves };
            delete remaining[transactionId];
            return { ...state, pendingSaves: remaining };
        }
        default:
            return state;
    }
}

export const annotationReducer = reduceAnnotation as Reducer<IAnnotationEditorState>;
