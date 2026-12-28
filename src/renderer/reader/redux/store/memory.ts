// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { IReaderRootState } from "readium-desktop/common/redux/states/renderer/readerRootState";
import { reduxSyncMiddleware } from "readium-desktop/renderer/reader/redux/middleware/sync";
import { rootReducer } from "readium-desktop/renderer/reader/redux/reducers";
import { rootSaga } from "readium-desktop/renderer/reader/redux/sagas";
import { applyMiddleware, legacy_createStore as createStore, type Store } from "redux";
import { composeWithDevTools } from "@redux-devtools/extension";
import createSagaMiddleware, { SagaMiddleware } from "redux-saga";

import { locatorHrefWatcherMiddleware } from "../middleware/locatorHrefWatcher";

export function initStore(preloadedState: Partial<IReaderRootState>): [Store<IReaderRootState>, SagaMiddleware] {
    const sagaMiddleware = createSagaMiddleware();
    // createAnnotation in ../sagas/note.ts uses the note.addUpdate action A as a
    // WeakMap key. Middleware before Redux-Saga must forward that same object locally.
    //
    //   putTyped(A)
    //     -> locatorHrefWatcherMiddleware   next(A)
    //     -> reduxSyncMiddleware            next(A) locally, separate copy over IPC
    //     -> sagaMiddleware                 next(A) to reducers, then channel.put(A)
    //     -> takeSpawnEvery                 take -> fork -> call(noteAddUpdate, A)
    //     -> annotationSelections.get(A)    original selection generation
    //
    // Even a shallow clone B = { ...A } changes the WeakMap key. Saga publishes the
    // action it received, so the position of middleware calling next(B) matters.
    // A missed lookup still allows the highlight to render.
    //
    //   Clone before Saga   channel.put(B) -> get(B) misses -> skip selection cleanup
    //   Clone after Saga    channel.put(A) -> get(A) succeeds even if reducers saw B
    const store = createStore(
        rootReducer(),
        preloadedState,
        composeWithDevTools(
            applyMiddleware(
                locatorHrefWatcherMiddleware,
                reduxSyncMiddleware,
                sagaMiddleware,
            ),
        ),
    );
    sagaMiddleware.run(rootSaga);
    return [store, sagaMiddleware];
}
