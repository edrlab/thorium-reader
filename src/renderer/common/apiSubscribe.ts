// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { TApiMethodName } from "readium-desktop/common/api/api.type";
import { Store, Unsubscribe } from "redux";

import { LAST_API_SUCCESS_ID } from "../../common/redux/states/api";

/**
 * subscribe to redux to automaticaly execute callback when any path in parameter is called on IPC
 *
 * don't forget to unsubscribe with the return value of function
 */
export function apiSubscribeFactory(storeCb: () => Store<any>) {

    return (pathArrayToRefresh: TApiMethodName[], cb: () => void | Promise<void>): Unsubscribe => {
        const store = storeCb();
        let lastSuccess = store.getState().api[LAST_API_SUCCESS_ID]?.data;

        // void cb();
        Promise.resolve(cb()).then((_v) => { /* noop */ }).catch((_err) => { /* debug(err); */ });

        return store.subscribe(() => {
            const data = store.getState().api[LAST_API_SUCCESS_ID]?.data;
            // Each successful result has its own object, even when timestamps coincide.
            if (!data || data === lastSuccess) {
                return;
            }
            lastSuccess = data;
            const path = `${data.moduleId}/${data.methodId}` as TApiMethodName;
            if (!data.error && pathArrayToRefresh.includes(path)) {
                Promise.resolve(cb()).then((_v) => { /* noop */ }).catch((_err) => { /* debug(err); */ });
            }
        });
    };
}
