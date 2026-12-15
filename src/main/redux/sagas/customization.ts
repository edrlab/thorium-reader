// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { getTranslator } from "readium-desktop/common/services/translator";
import { watchProfileCatalogAuthentication } from "./opdsAuthentication";
import { customizationActions, toastActions } from "readium-desktop/common/redux/actions";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import {
    customizationPackageProvisioningFromFolder, customizationWellKnownFolder, customizationPackageProvisioning,
    compareProfileVersion, isProfileFileCurrent, isProfileScanCurrent, PROFILE_STAGE_LIMIT_MS, type ProfileScan,
    sameVerifiedArchive, selectProfileVersion,
} from "readium-desktop/main/customization/provisioning";
import { error } from "readium-desktop/main/tools/error";
import * as fs from "node:fs";
import { nanoid } from "nanoid";
import {
    call as callTyped, select as selectTyped, put as putTyped, spawn as spawnTyped,
    race as raceTyped, delay as delayTyped, all as allTyped,
} from "typed-redux-saga/macro";
import { SagaGenerator } from "typed-redux-saga";
import path from "node:path";
import {
    ICustomizationLockInfo, ICustomizationProfileProvisioned, ICustomizationProfileProvisionedWithError,
} from "readium-desktop/common/redux/states/customization";
import { ProfileTimeoutError, transferProfile } from "readium-desktop/main/customization/transfer";
import type { TProfileFileEvent } from "readium-desktop/main/customization/watcher";
import { ToastType } from "readium-desktop/common/models/toast";
import { takeSpawnEvery } from "readium-desktop/common/redux/sagas/takeSpawnEvery";
import { EXT_THORIUM } from "readium-desktop/common/extension";

const filename_ = "readium-desktop:main:redux:sagas:customization";
const debug = debug_(filename_);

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

const pendingVerifications = new Map<string, AbortController>();
// An import's identifier is unknown until verification. A deletion invalidates only
// work for that identifier, including downloads that started before the deletion.
let generation = 0;
const deletedAt = new Map<string, number>();
const deleting = new Set<string>();

function invalidated(id: string, started: number) {
    return deleting.has(id) || (deletedAt.get(id) ?? 0) > started;
}

function cancelVerification(fileName: string) {
    const pending = pendingVerifications.get(fileName);
    pendingVerifications.delete(fileName);
    pending?.abort();
}

function retireSuperseded(selected: ICustomizationProfileProvisioned[], rejected: ICustomizationProfileProvisionedWithError[]) {
    for (const archive of rejected) {
        if ("error" in archive || deleting.has(archive.id)) continue;
        const winner = selected.find(({ id }) => id === archive.id);
        if (!winner || winner.fileName === archive.fileName) continue;
        try {
            if (!isProfileFileCurrent(winner) || !isProfileFileCurrent(archive)) continue;
            const file = path.join(customizationWellKnownFolder, archive.fileName);
            if (compareProfileVersion(winner, archive) === "conflict") {
                // Preserve both conflicting archives, but keep only the selected one discoverable.
                fs.renameSync(file, path.join(customizationWellKnownFolder, `${nanoid()}.conflict`));
            } else {
                fs.unlinkSync(file);
            }
            cancelVerification(archive.fileName);
        } catch (e) {
            debug("Could not retire superseded profile", archive.fileName, e);
        }
    }
}

export function* fileProvisionning(packageFileName: string, event: TProfileFileEvent = "change"): SagaGenerator<void> {
    const started = generation;
    cancelVerification(packageFileName);
    if (event === "unlink") {
        // A rename can report either half first. Resolve the name on disk before deactivating.
        const known = yield* selectTyped((state: ICommonRootState) =>
            state.customization.provision.some(({ fileName }) => fileName === packageFileName));
        if (known || fs.existsSync(path.join(customizationWellKnownFolder, packageFileName))) yield* reconcileProfiles();
        return;
    }

    const request = new AbortController();
    pendingVerifications.set(packageFileName, request);
    let profile: ICustomizationProfileProvisionedWithError;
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

    const provision = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
    const previous = provision.find(({ fileName }) => fileName === packageFileName);
    const remaining = provision.filter(({ fileName }) => fileName !== packageFileName);
    if ("error" in profile) {
        yield* putTyped(customizationActions.provisioning.build(remaining, [profile]));
    } else {
        const { id } = profile;
        if (invalidated(id, started)) return;
        // Only a directory scan can prove that two different names are distinct entries.
        if (!isProfileFileCurrent(profile) || remaining.some((entry) => entry.id === id)) {
            yield* reconcileProfiles();
            return;
        }
        if (previous && sameVerifiedArchive(previous, profile)) return;
        const [selected] = selectProfileVersion(remaining, profile);
        yield* putTyped(customizationActions.provisioning.build(selected, []));
    }
    if (previous) yield* deactivateUnavailableProfile(previous.id);
}

function* deactivateUnavailableProfile(previousId?: string): SagaGenerator<void> {
    const { activate, provision, lock } = yield* selectTyped((state: ICommonRootState) => state.customization);
    if (activate.id && (previousId === undefined || previousId === activate.id) &&
        !provision.some(({ id }) => id === activate.id)) {
        yield* putTyped(customizationActions.activating.build(""));
        if (lock.state === "ACTIVATING" && lock.lockInfo.id === activate.id) {
            yield* putTyped(customizationActions.lock.releaseActivation(lock.lockInfo.uuid));
        }
    }
}

function* scanProfiles(known?: ICustomizationProfileProvisioned[]): SagaGenerator<ProfileScan | undefined> {
    try {
        // A later archive may take minutes to verify. Recheck earlier entries and the
        // directory membership before publishing results or deleting any files.
        for (let attempt = 0; attempt < 3; attempt++) {
            const scan = yield* callTyped(customizationPackageProvisioningFromFolder, customizationWellKnownFolder, known);
            if (isProfileScanCurrent(scan)) return scan;
        }
        debug("Profile directory kept changing during verification");
    } catch (e) {
        debug("Could not verify the profile directory", e);
    }
    return undefined;
}

export function* sagaCustomizationProfileProvisioning(): SagaGenerator<void> {
    const scan = yield* scanProfiles();
    const [selected, rejected] = scan ?? [[], []];
    retireSuperseded(selected, rejected);
    yield* putTyped(customizationActions.provisioning.build(selected, rejected));
    yield* deactivateUnavailableProfile();
}

export function* reconcileProfiles(): SagaGenerator<void> {
    while (true) {
        const before = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
        const scan = yield* scanProfiles(before);
        if (!scan) return; // A transient directory error must not clear a running library.
        const current = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
        if (before !== current) continue;
        const [verified, rejected] = scan;
        // Deletion owns its identifier until all of its copies have been checked.
        const selected = deleting.size ? [
            ...verified.filter(({ id }) => !deleting.has(id)),
            ...current.filter(({ id }) => deleting.has(id)),
        ].sort((a, b) => a.id.localeCompare(b.id)) : verified;
        retireSuperseded(selected, rejected);
        if (selected.length === current.length && selected.every((profile, i) => profile === current[i])) return;
        yield* putTyped(customizationActions.provisioning.build(selected, rejected));
        yield* deactivateUnavailableProfile();
        return;
    }
}

function ownsLock(state: ICommonRootState, lockInfo: ICustomizationLockInfo) {
    const lock = state.customization.lock;
    return lock.state !== "IDLE" && lock.lockInfo.uuid === lockInfo.uuid;
}

function* installProfile(source: string, update?: ICustomizationProfileProvisioned, lockInfo?: ICustomizationLockInfo):
    SagaGenerator<ICustomizationProfileProvisioned | undefined> {
    const started = generation;
    const stagedName = `${nanoid()}_${update ? "update" : "import"}.part`;
    const stagedPath = path.join(customizationWellKnownFolder, stagedName);
    let pending: Promise<unknown> | undefined;
    try {
        const size = yield* runProfileStage((options) => {
            const transfer = transferProfile(source, stagedPath, options, update ? new Date(update.version).toISOString() : undefined);
            pending = transfer;
            return transfer;
        });
        if (size === undefined) {
            pending = undefined;
            return undefined;
        }
        if (lockInfo) {
            if (!(yield* selectTyped(ownsLock, lockInfo))) return undefined;
            yield* putTyped(customizationActions.lock.build("PROVISIONING", { ...lockInfo, fileSize: size }));
        }

        const candidate = yield* runProfileStage((options) => {
            const verification = customizationPackageProvisioning(stagedName, { ...options, requireSignature: !!update });
            pending = verification;
            return verification;
        });
        if ("error" in candidate) {
            if (update) {
                debug("Profile update verification failed", update.id, candidate.message);
                return undefined;
            }
            throw new Error(candidate.message);
        }
        if ((update && candidate.id !== update.id) || !Number.isFinite(candidate.version)) return undefined;
        if (lockInfo && !(yield* selectTyped(ownsLock, lockInfo))) return undefined;
        const profiles = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
        const current = profiles.find((entry) => entry.id === candidate.id);
        if (invalidated(candidate.id, started) || (update && current !== update)) return undefined;
        if ((current && !isProfileFileCurrent(current)) || !isProfileFileCurrent(candidate)) {
            yield* spawnTyped(reconcileProfiles);
            if (lockInfo) throw new Error("Profile changed during import");
            return undefined;
        }
        const decision = compareProfileVersion(current, candidate);
        if (decision !== "install") {
            if (update) return undefined;
            if (decision === "conflict") {
                yield* putTyped(toastActions.openRequest.build(ToastType.Error,
                    getTranslator().translate("message.notifications.profileVersionConflict")));
                return undefined;
            }
            if (decision === "older" && lockInfo) {
                yield* putTyped(toastActions.openRequest.build(ToastType.Info,
                    getTranslator().translate("message.notifications.profileOlderVersion")));
            }
            return current;
        }

        // No asynchronous gap between checking the selected archive and committing its replacement.
        const fileName = current?.fileName ?? lockInfo?.fileName ?? `${nanoid()}${EXT_THORIUM}`;
        fs.renameSync(stagedPath, path.join(customizationWellKnownFolder, fileName));
        pending = undefined;
        cancelVerification(fileName);
        candidate.fileName = fileName;
        const [selected] = selectProfileVersion(profiles, candidate);
        yield* putTyped(customizationActions.provisioning.build(selected, []));
        // Verification of unrelated files must not hold the manual activation lock.
        yield* spawnTyped(reconcileProfiles);
        if (invalidated(candidate.id, started)) return undefined;
        return yield* selectTyped((state: ICommonRootState) =>
            state.customization.provision.find(({ id }) => id === candidate.id));
    } finally {
        if (pending !== undefined) {
            // Cancellation can leave a rename or ZIP read in flight until the aborted operation settles.
            const discard = () => {
                try {
                    fs.rmSync(stagedPath, { force: true });
                } catch (e) {
                    debug("Could not remove staged profile", stagedName, e);
                }
            };
            void pending.then(discard, discard);
        }
    }
}

export function* acquireProvisionsActivates(action: customizationActions.acquire.TAction): SagaGenerator<void> {
    const source = action.payload.httpUrlOrFilePath;
    if (!source) return;
    const remote = /^https?:\/\//i.test(source);
    if (!remote && path.extname(source) !== EXT_THORIUM) return;
    const fileName = nanoid(10) + (remote ? "_downloaded_profile.thorium" : "_" + path.basename(source));
    const lock = yield* selectTyped((state: ICommonRootState) => state.customization.lock);
    // Concurrent imports may install independently, but only the lock owner activates.
    const lockInfo: ICustomizationLockInfo = lock.state === "IDLE" ? {
        uuid: nanoid(), fileName, packagePath: path.join(customizationWellKnownFolder, fileName), originHttpUrlOrFilePath: source,
    } : undefined;
    if (lockInfo) yield* putTyped(customizationActions.lock.build(remote ? "DOWNLOAD" : "COPY", lockInfo));
    let activating = false;
    try {
        const profile = yield* installProfile(source, undefined, lockInfo);
        if (!profile || !lockInfo || !(yield* selectTyped(ownsLock, lockInfo))) return;
        const progress = yield* selectTyped((state: ICommonRootState) => state.customization.lock.lockInfo);
        yield* putTyped(customizationActions.lock.build("ACTIVATING", {
            ...progress, id: profile.id, fileName: profile.fileName, packagePath: path.join(customizationWellKnownFolder, profile.fileName),
        }));
        yield* putTyped(customizationActions.activating.build(profile.id));
        activating = true;
    } catch (e) {
        debug("Profile acquisition failed", fileName, e);
        if (lockInfo && !(yield* selectTyped(ownsLock, lockInfo))) return;
        const translator = getTranslator();
        const message = e instanceof ProfileTimeoutError
            ? translator.translate("message.notifications.profileTimeout")
            : translator.translate("message.notifications.profileProvisionFailed");
        yield* putTyped(toastActions.openRequest.build(ToastType.Error, message));
    } finally {
        if (!activating && lockInfo && (yield* selectTyped(ownsLock, lockInfo))) {
            yield* putTyped(customizationActions.lock.build("IDLE"));
        }
    }
}

export function* updateProfile(id: string): SagaGenerator<void> {
    const installed = yield* selectTyped((state: ICommonRootState) =>
        state.customization.provision.find((entry) => entry.id === id));
    if (!installed?.selfLinkUrl || !Number.isFinite(installed.version) || deleting.has(id) || updating.has(id)) return;
    const request = Symbol();
    updating.set(id, request);
    try {
        yield* installProfile(installed.selfLinkUrl, installed);
    } finally {
        // A reinstall may already have started a new request for the same identifier.
        if (updating.get(id) === request) updating.delete(id);
    }
}

export function* deleteProfile(action: customizationActions.deleteProfile.TAction): SagaGenerator<void> {
    const { fileName } = action.payload;
    const profiles = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
    const target = profiles.find((entry) => entry.fileName === fileName);
    if (!target || deleting.has(target.id)) return;
    deleting.add(target.id);
    let checkedAllCopies = false;
    try {
        // Find copies that the watcher may not have reported yet. Remove the selected file last.
        const scan = yield* scanProfiles(profiles);
        if (!scan || scan[1].some((entry) => "error" in entry && (entry.timedOut || !isProfileFileCurrent(entry)))) {
            throw new Error("Cannot identify all copies of the profile");
        }
        checkedAllCopies = true;
        const [selected, rejected] = scan;
        const copies = [...selected, ...rejected].filter((entry): entry is ICustomizationProfileProvisioned =>
            !("error" in entry) && entry.id === target.id && entry.fileName !== fileName);
        const current = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
        if (!current.includes(target)) throw new Error("Profile changed during deletion");
        if (!isProfileFileCurrent(target) && fs.existsSync(path.join(customizationWellKnownFolder, fileName))) {
            throw new Error("Profile changed during deletion");
        }
        for (const profile of [...copies, target]) {
            const file = path.join(customizationWellKnownFolder, profile.fileName);
            if (!isProfileFileCurrent(profile) && fs.existsSync(file)) throw new Error("Profile changed during deletion");
            try {
                fs.unlinkSync(file);
            } catch (e) {
                if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
            }
            cancelVerification(profile.fileName);
        }
        clearTimeout(updateCooldowns.get(target.id));
        updateCooldowns.delete(target.id);
        updating.delete(target.id);
        yield* putTyped(customizationActions.provisioning.build(current.filter((entry) => entry !== target), []));
        yield* deactivateUnavailableProfile(target.id);
    } catch (e) {
        debug("Could not delete profile", fileName, e);
        yield* putTyped(toastActions.openRequest.build(ToastType.Error,
            getTranslator().translate("message.notifications.profileDeleteFailed")));
    } finally {
        deleting.delete(target.id);
        deletedAt.set(target.id, ++generation);
    }
    // Do not immediately retry a timed-out archive or retire any copies after an incomplete scan.
    if (checkedAllCopies) yield* reconcileProfiles();
}

const updating = new Map<string, symbol>();
const updateCooldowns = new Map<string, NodeJS.Timeout>();

function* checkProfileUpdate(action: customizationActions.activating.TAction | customizationActions.requestActivation.TAction) {
    const { id } = action.payload;
    if (!id || deleting.has(id) || updateCooldowns.has(id) || updating.has(id)) return;
    const eligible = yield* selectTyped((state: ICommonRootState) =>
        state.customization.provision.some((entry) => entry.id === id && !!entry.selfLinkUrl));
    if (!eligible) return;
    updateCooldowns.set(id, setTimeout(() => updateCooldowns.delete(id), 10 * 60_000));
    yield* callTyped(updateProfile, id);
}

function* requestActivation(action: customizationActions.requestActivation.TAction) {
    const { id, startup } = action.payload;
    const { lock, provision, activate } = yield* selectTyped((state: ICommonRootState) => state.customization);
    if (startup) {
        if (lock.state === "IDLE" && activate.id === id) yield* checkProfileUpdate(action);
        return;
    }
    // A renderer can still show IDLE while a new import is already underway in main.
    if (lock.state !== "IDLE") {
        yield* putTyped(toastActions.openRequest.build(ToastType.Info, getTranslator().translate("message.notifications.profileBusy")));
        return;
    }
    if (id && (deleting.has(id) || !provision.some((entry) => entry.id === id))) {
        yield* putTyped(toastActions.openRequest.build(ToastType.Error, getTranslator().translate("message.notifications.profileActivationFailed")));
        return;
    }
    yield* putTyped(customizationActions.activating.build(id));
}

export function saga() {
    return allTyped([
        spawnTyped(watchProfileCatalogAuthentication),
        takeSpawnEvery(
            customizationActions.acquire.ID,
            acquireProvisionsActivates,
            (e) => error(filename_, e),
        ),
        takeSpawnEvery(
            customizationActions.deleteProfile.ID,
            deleteProfile,
            (e) => error(filename_, e),
        ),
        takeSpawnEvery(
            customizationActions.requestActivation.ID,
            requestActivation,
            (e) => debug(e),
        ),
        takeSpawnEvery(
            customizationActions.activating.ID,
            checkProfileUpdate,
            (e) => debug(e),
        )]);
}
