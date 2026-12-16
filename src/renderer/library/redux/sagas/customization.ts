// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { customizationActions, toastActions } from "readium-desktop/common/redux/actions";
import { ToastType } from "readium-desktop/common/models/toast";
import { takeSpawnEvery } from "readium-desktop/common/redux/sagas/takeSpawnEvery";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import { selectActiveProfile } from "readium-desktop/common/redux/states/customization";
import { getTranslator } from "readium-desktop/common/services/translator";
import { logEvent } from "readium-desktop/renderer/common/analytics";
import { watchProfileTheme } from "readium-desktop/renderer/common/customization/profileTheme";
import { all as allTyped, call as callTyped, put as putTyped, select as selectTyped, spawn as spawnTyped } from "typed-redux-saga/macro";

const debug = debug_("readium-desktop:renderer:library:saga:customization");

// Welcome, catalog login and analytics belong to explicit activation and startup only.
function* profileActivatingAction(action: customizationActions.activating.TAction) {
    const { id } = action.payload;
    const { activate, history, lock } = yield* selectTyped((state: ICommonRootState) => state.customization);
    if (activate.id !== id) return;
    const completingImport = lock.state === "ACTIVATING" && lock.lockInfo.id === id;
    try {
        if (!id) {
            yield* putTyped(customizationActions.welcomeScreen.build(false));
            return;
        }
        const profile = yield* selectTyped(selectActiveProfile);
        if (!profile) throw new Error("Profile is no longer available");
        const acknowledged = history.find((entry) => entry.id === id);
        const showWelcome = !acknowledged || (acknowledged.version !== undefined && acknowledged.version !== profile.version);
        yield* putTyped(customizationActions.welcomeScreen.build(showWelcome));

        const login = customizationActions.triggerOpdsAuth.forProfile(profile);
        if (login) yield* putTyped(login);
        yield* callTyped(logEvent, "profile_activate");
    } catch (e) {
        debug("Could not activate profile", id, e);
        yield* putTyped(toastActions.openRequest.build(ToastType.Error, getTranslator().translate("message.notifications.profileActivationFailed")));
    } finally {
        if (completingImport) {
            const current = yield* selectTyped((state: ICommonRootState) => state.customization.lock);
            if (current.state === "ACTIVATING" && current.lockInfo.uuid === lock.lockInfo.uuid) {
                yield* putTyped(customizationActions.lock.releaseActivation(lock.lockInfo.uuid));
            }
        }
    }
}

export function saga() {
    return allTyped([
        spawnTyped(watchProfileTheme),
        takeSpawnEvery(customizationActions.activating.ID, profileActivatingAction, (e) => debug(e)),
        callTyped(function* () {
            const { lock } = yield* selectTyped((state: ICommonRootState) => state.customization);
            const profile = yield* selectTyped(selectActiveProfile);
            if (lock.state === "ACTIVATING") {
                if (profile && lock.lockInfo.id === profile.id) {
                    // A reload can interrupt handoff from the main process. Do not poll twice.
                    yield* callTyped(profileActivatingAction, customizationActions.activating.build(profile.id));
                    return;
                }
                yield* putTyped(customizationActions.lock.releaseActivation(lock.lockInfo.uuid));
            }
            if (profile && (yield* selectTyped((state: ICommonRootState) => state.customization.lock.state)) === "IDLE") {
                // Hydration already selected this profile. Do not replay a possibly stale selection in main.
                yield* putTyped(customizationActions.requestActivation.build(profile.id, true));
                yield* callTyped(profileActivatingAction, customizationActions.activating.build(profile.id));
            }
        }),
    ]);
}
