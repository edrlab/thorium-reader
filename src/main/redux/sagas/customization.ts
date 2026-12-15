// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { getTranslator } from "readium-desktop/common/services/translator";
import { triggerCatalogOpdsAuthentication } from "./opdsAuthentication";
import { customizationActions, toastActions } from "readium-desktop/common/redux/actions";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import {
    customizationPackageProvisioningFromFolder, customizationWellKnownFolder, customizationPackageProvisioning,
    customizationPackageProvisioningCheckVersion, isProfileFileCurrent, PROFILE_STAGE_LIMIT_MS, sameVerifiedArchive,
} from "readium-desktop/main/customization/provisioning";
import { tryCatch } from "readium-desktop/utils/tryCatch";
import { takeSpawnLeading } from "readium-desktop/common/redux/sagas/takeSpawnLeading";
import { error } from "readium-desktop/main/tools/error";
import * as fs from "node:fs";
import { nanoid } from "nanoid";
import {
    actionChannel as actionChannelTyped, call as callTyped, select as selectTyped, put as putTyped,
    take as takeTyped, race as raceTyped, delay as delayTyped, all as allTyped,
} from "typed-redux-saga/macro";
import { SagaGenerator } from "typed-redux-saga";
import type { Action } from "redux";
import path from "node:path";
import {
    ICustomizationLockInfo, ICustomizationProfileProvisionedWithError,
} from "readium-desktop/common/redux/states/customization";
import { ProfileTimeoutError, transferProfile } from "readium-desktop/main/customization/transfer";
import type { TProfileFileEvent } from "readium-desktop/main/customization/watcher";
import { ToastType } from "readium-desktop/common/models/toast";
import { takeSpawnEvery } from "readium-desktop/common/redux/sagas/takeSpawnEvery";
import { EXT_THORIUM } from "readium-desktop/common/extension";

const filename_ = "readium-desktop:main:redux:sagas:customization";
const debug = debug_(filename_);

const WATCHER_WAIT_MS = 10_000;
const STAGE_IDLE_MS = 30_000;

// Each transfer and verification gets its own deadlines. Check the last progress
// timestamp when the timer fires instead of scheduling a timer for every chunk.
function* runProfileStage<T>(
    operation: (options: { signal: AbortSignal; onProgress: () => void }) => Promise<T>,
    controller = new AbortController(),
): SagaGenerator<T> {
    let lastProgress = performance.now();
    let completed = false;
    try {
        const { result, stalled, expired } = yield* raceTyped({
            result: callTyped(() => operation({
                signal: controller.signal,
                onProgress: () => { lastProgress = performance.now(); },
            })),
            stalled: callTyped(function* (): SagaGenerator<boolean> {
                let remaining = STAGE_IDLE_MS;
                while (remaining > 0) {
                    yield* delayTyped(Math.ceil(remaining));
                    remaining = STAGE_IDLE_MS - (performance.now() - lastProgress);
                }
                return true;
            }),
            expired: delayTyped(PROFILE_STAGE_LIMIT_MS),
        });
        if (stalled || expired) throw new ProfileTimeoutError("Profile operation timed out");
        completed = true;
        return result;
    } finally {
        if (!completed) controller.abort();
    }
}

// A watcher event can replace or remove a file while the import fallback is verifying it.
const pendingVerifications = new Map<string, AbortController>();

export function* fileProvisionning(packageFileName: string, event: TProfileFileEvent = "change"): SagaGenerator<void> {
    let profile: ICustomizationProfileProvisionedWithError | undefined;
    const pending = pendingVerifications.get(packageFileName);
    // A delayed initial notification can arrive after the fallback has started.
    if (pending && event === "add") return;
    pending?.abort();
    if (event === "unlink") {
        pendingVerifications.delete(packageFileName);
        if (pending) {
            profile = { fileName: packageFileName, error: true, message: "Profile removed during verification" };
        }
    } else {
        const request = new AbortController();
        pendingVerifications.set(packageFileName, request);
        try {
            profile = yield* runProfileStage((options) => customizationPackageProvisioning(packageFileName, options), request);
        } catch (e) {
            profile = { fileName: packageFileName, error: true, timedOut: e instanceof ProfileTimeoutError, message: String(e) };
        } finally {
            if (pendingVerifications.get(packageFileName) === request) {
                pendingVerifications.delete(packageFileName);
            } else {
                profile = undefined;
            }
        }
        if (!profile) return;
    }

    // Merge into the current list so updates made during verification survive.
    const provision = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
    const previous = provision.find(({ fileName }) => fileName === packageFileName);
    if (!previous && !profile) return;
    // Chokidar can coalesce a replacement into the initial add. Compare only after verification.
    if (previous && profile && !("error" in profile) && sameVerifiedArchive(previous, profile)) return;
    let packagesProvisionedAndLatest = provision.filter(({ fileName }) => fileName !== packageFileName);
    let packagesNotProvisionedOrOnError: ICustomizationProfileProvisionedWithError[] = [];

    if (profile) {
        if ("error" in profile) {
            debug("Profile verification failed", profile.message);
            packagesNotProvisionedOrOnError.push(profile);
        } else {
            [packagesProvisionedAndLatest, packagesNotProvisionedOrOnError] = customizationPackageProvisioningCheckVersion(
                packagesProvisionedAndLatest, packagesNotProvisionedOrOnError, profile,
            );
        }
    }

    debug("dispatch provisionning action with ", JSON.stringify(packagesProvisionedAndLatest)/*.slice(0, 100)+"..."*/);
    yield* putTyped(customizationActions.provisioning.build(packagesProvisionedAndLatest, packagesNotProvisionedOrOnError));

    if (previous) {
        yield* deactivateUnavailableProfile(previous.id);
    }

    // TODO: how to warn user of potentially a new version of the packages id, we have to put a diff between version for a same id !
    // And mostly a technical issue, how to update the view with the update. package streamer follow a package id



}

const removePackageProfile = (packages: ICustomizationProfileProvisionedWithError[]) => {
    for (const profile of packages) {
        // Keep rejected archives, including profiles that need to be re-signed after an upgrade.
        if ("error" in profile) continue;
        const { fileName } = profile;
        debug("REMOVE (unlinkSync):", fileName);
        try {
            fs.unlinkSync(path.join(customizationWellKnownFolder, fileName));
        } catch (e) {
            debug("not removed !?", e);
        }
    }
};


function* deactivateUnavailableProfile(previousId?: string): SagaGenerator<void> {
    const { activate, provision } = yield* selectTyped((state: ICommonRootState) => state.customization);
    if (activate.id && (previousId === undefined || previousId === activate.id) &&
        !provision.some(({ id }) => id === activate.id)) {
        debug("Active profile unavailable or invalid, reverting to the default profile");
        yield* putTyped(customizationActions.activating.build(""));
    }
}

export function* sagaCustomizationProfileProvisioning() {
    const scan = yield* callTyped(() => tryCatch(() => customizationPackageProvisioningFromFolder(customizationWellKnownFolder), filename_));
    const [packagesProvisionedAndLatest, packagesNotProvisionedOrOnError] = scan ?? [[], []];
    yield* putTyped(customizationActions.provisioning.build(packagesProvisionedAndLatest, packagesNotProvisionedOrOnError));

    removePackageProfile(packagesNotProvisionedOrOnError);

    yield* deactivateUnavailableProfile();
}

export function* acquireProvisionsActivates(action: customizationActions.acquire.TAction) {
    const source = action.payload.httpUrlOrFilePath;
    if (!source) return;
    const remote = /^https?:\/\//i.test(source);
    if (!remote && path.extname(source) !== EXT_THORIUM) return;

    const fileName = nanoid(10) + (remote ? "_downloaded_profile.thorium" : "_" + path.basename(source));
    const packagePath = path.join(customizationWellKnownFolder, fileName);
    const lockInfo: ICustomizationLockInfo = {
        uuid: nanoid(), fileName, packagePath, originHttpUrlOrFilePath: source,
    };
    const lock = yield* selectTyped((state: ICommonRootState) => state.customization.lock);
    if (lock.state !== "IDLE") {
        // A concurrent import may install the profile, but only the lock owner activates it.
        yield* runProfileStage((options) => transferProfile(source, packagePath, options));
        return;
    }

    const ownsLock = (state: ICommonRootState) => state.customization.lock.lockInfo.uuid === lockInfo.uuid &&
        state.customization.lock.state !== "IDLE";
    yield* putTyped(customizationActions.lock.build(remote ? "DOWNLOAD" : "COPY", lockInfo));
    // Subscribe before publishing the file so even an immediate watcher result is retained.
    const results = yield* actionChannelTyped((event: Action): event is customizationActions.provisioning.TAction => {
        if (event.type !== customizationActions.provisioning.ID) return false;
        const { provsionedPackages, errorPackages } = (event as customizationActions.provisioning.TAction).payload;
        return provsionedPackages.some((entry) => entry.fileName === fileName) ||
            errorPackages.some((entry) => entry.fileName === fileName);
    });
    let activating = false;
    try {
        const fileSize = yield* runProfileStage((options) => transferProfile(source, packagePath, options));
        if (!(yield* selectTyped(ownsLock))) return;
        yield* putTyped(customizationActions.lock.build("PROVISIONING", { ...lockInfo, fileSize }));

        const { result, expired } = yield* raceTyped({
            result: takeTyped(results),
            fallback: callTyped(function* () {
                yield* delayTyped(WATCHER_WAIT_MS);
                yield* fileProvisionning(fileName, "add");
                // Only a matching result or the deadline may finish the acquisition.
                yield* takeTyped(() => false);
            }),
            // Bound the wait even if repeated replacements keep restarting verification.
            expired: delayTyped(WATCHER_WAIT_MS + PROFILE_STAGE_LIMIT_MS),
        });
        if (!(yield* selectTyped(ownsLock))) return;
        if (expired) throw new ProfileTimeoutError("Profile verification timed out");

        const { provsionedPackages: profiles, errorPackages } = result.payload;
        let installed = profiles.find((entry) => entry.fileName === fileName);
        if (!installed) {
            const rejected = errorPackages.find((entry) => entry.fileName === fileName);
            if (!rejected) throw new Error("Missing provisioning result");
            if ("error" in rejected) {
                if (rejected.timedOut) throw new ProfileTimeoutError(rejected.message);
                throw new Error(rejected.message);
            }
            // An older version of the same profile was imported. Activate the latest one.
            installed = profiles.find((entry) => entry.id === rejected.id);
        }
        if (!installed) throw new Error("Profile unavailable after verification");

        yield* putTyped(customizationActions.lock.build("ACTIVATING", { ...lockInfo, fileSize, id: installed.id }));
        yield* putTyped(customizationActions.activating.build(installed.id));
        activating = true;
    } catch (e) {
        debug("Profile acquisition failed", fileName, e);
        if (!(yield* selectTyped(ownsLock))) return;
        const key = e instanceof ProfileTimeoutError ? "message.notifications.profileTimeout" : "message.notifications.profileProvisionFailed";
        yield* putTyped(toastActions.openRequest.build(ToastType.Error, getTranslator().translate(key)));
    } finally {
        results.close();
        if (!activating && (yield* selectTyped(ownsLock))) yield* putTyped(customizationActions.lock.build("IDLE"));
    }
}

export function* updateProfile(id: string): SagaGenerator<void> {
    const installed = yield* selectTyped((state: ICommonRootState) =>
        state.customization.provision.find((entry) => entry.id === id));
    if (!installed?.selfLinkUrl || !Number.isFinite(installed.version)) return;

    // Neither the watcher nor the startup scan can discover the staged archive.
    const stagedName = `${nanoid()}_update.part`;
    const stagedPath = path.join(customizationWellKnownFolder, stagedName);
    let pending: Promise<unknown> | undefined;
    try {
        const size = yield* runProfileStage((options) => {
            const transfer = transferProfile(installed.selfLinkUrl, stagedPath, options, new Date(installed.version).toISOString());
            pending = transfer;
            return transfer;
        });
        if (size === undefined) {
            pending = undefined;
            return;
        }

        const candidate = yield* runProfileStage((options) => {
            const verification = customizationPackageProvisioning(stagedName, { ...options, requireSignature: true });
            pending = verification;
            return verification;
        });
        if ("error" in candidate) {
            debug("Profile update verification failed", id, candidate.message);
            return;
        }
        if (candidate.id !== id || !Number.isFinite(candidate.version) || candidate.version <= installed.version) {
            debug("Ignoring mismatched or outdated profile update", id, candidate.id, candidate.version);
            return;
        }

        const profiles = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
        const current = profiles.find((entry) => entry.id === id);
        if (current !== installed || !isProfileFileCurrent(installed) || !isProfileFileCurrent(candidate)) {
            debug("Profile removed or replaced during update", id);
            return;
        }

        // Replace in place so deleting the update cannot restore its predecessor on restart.
        fs.renameSync(stagedPath, path.join(customizationWellKnownFolder, installed.fileName));
        pending = undefined;
        const previousRead = pendingVerifications.get(installed.fileName);
        pendingVerifications.delete(installed.fileName);
        previousRead?.abort();
        candidate.fileName = installed.fileName;
        yield* putTyped(customizationActions.provisioning.build(
            profiles.map((entry) => entry === current ? candidate : entry), [],
        ));
    } finally {
        if (pending !== undefined) {
            // Cancellation can leave a rename or ZIP read in flight until the aborted operation settles.
            const discard = () => {
                try {
                    fs.rmSync(stagedPath, { force: true });
                } catch (e) {
                    debug("Could not remove staged profile update", stagedName, e);
                }
            };
            void pending.then(discard, discard);
        }
    }
}

export function* deleteProfile(action: customizationActions.deleteProfile.TAction): SagaGenerator<void> {
    const { fileName } = action.payload;
    const installed = yield* selectTyped((state: ICommonRootState) =>
        state.customization.provision.some((entry) => entry.fileName === fileName));
    if (!installed) return;
    try {
        fs.unlinkSync(path.join(customizationWellKnownFolder, fileName));
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
            debug("Could not delete profile", fileName, e);
            return;
        }
    }
    // A remove during Chokidar's initial write-stability check can produce no unlink event.
    yield* fileProvisionning(fileName, "unlink");
}

let updateCooldown: NodeJS.Timeout;

export function saga() {

    return allTyped([
        takeSpawnLeading(
            customizationActions.triggerOpdsAuth.ID,
            triggerCatalogOpdsAuthentication,
            (e) => error(filename_, e),
        ),
        takeSpawnEvery(
            customizationActions.acquire.ID,
            acquireProvisionsActivates,
            (e) => error(filename_, e),
        ),
        takeSpawnLeading(
            customizationActions.deleteProfile.ID,
            deleteProfile,
            (e) => error(filename_, e),
        ),
        takeSpawnLeading(
            customizationActions.activating.ID,
            function* (action: customizationActions.activating.TAction) {

                const { id } = action.payload;
                if (!id || updateCooldown) return;
                updateCooldown = setTimeout(() => { updateCooldown = undefined; }, 10 * 60_000);
                yield* callTyped(updateProfile, id);

            },
            (e) => debug(e),
        )]);
}
