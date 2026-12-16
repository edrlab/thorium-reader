// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { randomUUID } from "node:crypto";
import { SHUTDOWN } from "../actions/app";
import { getTranslator } from "readium-desktop/common/services/translator";
import { watchProfileCatalogAuthentication } from "./opdsAuthentication";
import { customizationActions, toastActions } from "readium-desktop/common/redux/actions";
import { ICommonRootState } from "readium-desktop/common/redux/states/commonRootState";
import {
    customizationPackageProvisioningFromFolder, customizationWellKnownFolder, customizationPackageProvisioning,
    compareProfileVersion, isProfileFileCurrent, isProfileScanCurrent, PROFILE_STAGE_LIMIT_MS, type ProfileScan,
    sameVerifiedArchive, selectProfileVersion, isProfileDirectory, refreshProfileFileRevision,
} from "readium-desktop/main/customization/provisioning";
import { profileLockDelay } from "readium-desktop/main/customization/filesystem";
import { error } from "readium-desktop/main/tools/error";
import * as fs from "node:fs";
import { nanoid } from "nanoid";
import {
    call as callTyped, select as selectTyped, put as putTyped, spawn as spawnTyped,
    race as raceTyped, delay as delayTyped, all as allTyped,
    actionChannel as actionChannelTyped, fork as forkTyped, take as takeTyped,
} from "typed-redux-saga/macro";
import { SagaGenerator } from "typed-redux-saga";
import path from "node:path";
import {
    ICustomizationLockInfo, ICustomizationProfileProvisioned, ICustomizationProfileProvisionedWithError,
    canCheckProfileUpdate, IProfileUpdateStatus, TProfileUpdateOutcome,
} from "readium-desktop/common/redux/states/customization";
import {
    ProfileNetworkError, ProfileTimeoutError, transferProfile, type ProfileValidators,
} from "readium-desktop/main/customization/transfer";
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

function unlinkArchive(archive: ICustomizationProfileProvisioned, others: ICustomizationProfileProvisionedWithError[]) {
    fs.unlinkSync(path.join(customizationWellKnownFolder, archive.fileName));
    for (const other of others) {
        if (other !== archive && !("error" in other) && sameVerifiedArchive(archive, other)) {
            refreshProfileFileRevision(other);
        }
    }
}

function retireSuperseded(selected: ICustomizationProfileProvisioned[], rejected: ICustomizationProfileProvisionedWithError[]) {
    for (const archive of rejected) {
        if ("error" in archive || deleting.has(archive.id)) continue;
        const winner = selected.find(({ id }) => id === archive.id);
        if (!winner || winner.fileName === archive.fileName) continue;
        try {
            if (!isProfileFileCurrent(winner) || !isProfileFileCurrent(archive)) continue;
            if (compareProfileVersion(winner, archive) === "conflict") {
                // Preserve both conflicting archives, but keep only the selected one discoverable.
                const file = path.join(customizationWellKnownFolder, archive.fileName);
                fs.renameSync(file, path.join(customizationWellKnownFolder, `${nanoid()}.conflict`));
            } else {
                unlinkArchive(archive, [winner, ...rejected]);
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
        if (previous) {
            if (!profile.timedOut) yield* reconcileProfiles();
            return;
        }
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
    const failures = new WeakMap<ICustomizationProfileProvisioned, {
        archive: ICustomizationProfileProvisionedWithError; since: number;
    }>();
    while (true) {
        const before = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
        const scan = yield* scanProfiles(before);
        if (!scan) return; // A transient directory error must not clear a running library.
        const current = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
        if (before !== current) continue;
        const [verified, rejected] = scan;
        // A paused external copy can appear stable to the watcher. Keep the last
        // verified presentation while retrying, but never read its changed file.
        const retained = new Set(deleting);
        const names = new Set([...verified, ...rejected].map(({ fileName }) => fileName));
        const now = performance.now();
        let retryIn = Infinity;
        for (const entry of rejected) {
            if (!("error" in entry)) continue;
            // Treat a case-only rename as an alias only when the old spelling
            // still resolves and isn't a separate directory entry.
            const prior = current.find((profile) => profile.fileName === entry.fileName) ??
                current.find(({ fileName }) => !names.has(fileName) && fileName.toLowerCase() === entry.fileName.toLowerCase() &&
                    fs.existsSync(path.join(customizationWellKnownFolder, fileName)));
            if (!prior || verified.includes(prior)) continue;
            // An unreadable archive is inconclusive. Keep just that installation
            // until the next scan, without delaying changes to unrelated profiles.
            if (entry.timedOut || !isProfileFileCurrent(entry)) {
                retained.add(prior.id);
                continue;
            }
            let failure = failures.get(prior);
            if (!failure || (failure.archive !== entry && !isProfileFileCurrent(failure.archive))) {
                failure = { archive: entry, since: now };
                failures.set(prior, failure);
            }
            const elapsed = now - failure.since;
            const next = [1000, 3000, 7000].find((time) => time > elapsed);
            if (next !== undefined) {
                retained.add(prior.id);
                retryIn = Math.min(retryIn, next - elapsed);
            }
        }
        const selected = retained.size ? [
            ...verified.filter(({ id }) => !retained.has(id)),
            ...current.filter(({ id }) => retained.has(id)),
        ].sort((a, b) => a.id.localeCompare(b.id)) : verified;
        retireSuperseded(selected, rejected);
        if (selected.length !== current.length || selected.some((profile, i) => profile !== current[i])) {
            yield* putTyped(customizationActions.provisioning.build(selected, rejected));
            yield* deactivateUnavailableProfile();
        }
        if (!Number.isFinite(retryIn)) return;
        yield* delayTyped(Math.ceil(retryIn));
    }
}

function ownsLock(state: ICommonRootState, lockInfo: ICustomizationLockInfo) {
    const lock = state.customization.lock;
    return lock.state !== "IDLE" && lock.lockInfo.uuid === lockInfo.uuid;
}

interface IInstallResult {
    outcome: TProfileUpdateOutcome;
    profile?: ICustomizationProfileProvisioned;
    validators?: ProfileValidators;
}

interface IProfileCheck {
    profile: ICustomizationProfileProvisioned;
    requestId: string;
    validators?: ProfileValidators;
    cooldownUntil?: number;
}

// Only main retains archive identity across scans. Reinstalling the same revision
// must not inherit the previous installation's request, cooldown or validators.
const checks = new WeakMap<ICustomizationProfileProvisioned, IProfileCheck>();

function* installProfile(source: string, check?: IProfileCheck, lockInfo?: ICustomizationLockInfo):
    SagaGenerator<IInstallResult> {
    const update = check?.profile;
    const started = generation;
    const stagedName = `${nanoid()}_${update ? "update" : "import"}.part`;
    const stagedPath = path.join(customizationWellKnownFolder, stagedName);
    if (!isProfileDirectory(customizationWellKnownFolder)) throw new Error("Expected a regular profile directory");
    let pending: Promise<unknown> | undefined;
    try {
        const download = yield* runProfileStage((options) => {
            const transfer = transferProfile(source, stagedPath, options, check ? check.validators ?? {} : undefined);
            pending = transfer;
            return transfer;
        });
        if (download.status === "unchanged") {
            pending = undefined;
            return { outcome: "unchanged", validators: download.validators };
        }
        if (lockInfo) {
            if (!(yield* selectTyped(ownsLock, lockInfo))) return { outcome: "superseded" };
            yield* putTyped(customizationActions.lock.build("PROVISIONING", { ...lockInfo, fileSize: download.size }));
        }

        let candidate: ICustomizationProfileProvisionedWithError;
        try {
            candidate = yield* runProfileStage((options) => {
                const verification = customizationPackageProvisioning(stagedName, { ...options, requireSignature: !!update });
                pending = verification;
                return verification;
            });
        } catch (e) {
            // Re-downloading the same archive cannot remedy a local verification timeout.
            if (update && e instanceof ProfileTimeoutError) return { outcome: "timeout" };
            throw e;
        }
        if ("error" in candidate) {
            if (update) {
                debug("Profile update verification failed", update.id, candidate.message);
                return { outcome: candidate.timedOut ? "timeout" : "invalid" };
            }
            throw new Error(candidate.message);
        }
        if ((update && candidate.id !== update.id) || !Number.isFinite(candidate.version)) return { outcome: "invalid" };
        if (lockInfo && !(yield* selectTyped(ownsLock, lockInfo))) return { outcome: "superseded" };
        let profiles = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
        const current = profiles.find((entry) => entry.id === candidate.id);
        if (invalidated(candidate.id, started) || (update && (current !== update || checks.get(update) !== check))) {
            return { outcome: "superseded" };
        }
        if ((current && !isProfileFileCurrent(current)) || !isProfileFileCurrent(candidate)) {
            yield* spawnTyped(reconcileProfiles);
            if (lockInfo) throw new Error("Profile changed during import");
            return { outcome: "superseded" };
        }
        const decision = compareProfileVersion(current, candidate);
        if (decision !== "install") {
            if (update) return decision === "identical"
                ? { outcome: "unchanged", validators: download.validators } : { outcome: decision };
            if (decision === "conflict") {
                yield* putTyped(toastActions.openRequest.build(ToastType.Error,
                    getTranslator().translate("message.notifications.profileVersionConflict")));
                return { outcome: "conflict" };
            }
            if (decision === "older" && lockInfo) {
                yield* putTyped(toastActions.openRequest.build(ToastType.Info,
                    getTranslator().translate("message.notifications.profileOlderVersion")));
            }
            return { outcome: decision === "older" ? "older" : "unchanged", profile: current };
        }

        // No asynchronous gap between checking the selected archive and committing its replacement.
        const fileName = current?.fileName ?? lockInfo?.fileName ?? `${nanoid()}${EXT_THORIUM}`;
        for (let attempt = 0; ; attempt++) {
            try {
                fs.renameSync(stagedPath, path.join(customizationWellKnownFolder, fileName));
                break;
            } catch (error) {
                const delay = profileLockDelay(error, attempt);
                if (!delay) throw error;
                yield* delayTyped(delay);
            }
            if (lockInfo && !(yield* selectTyped(ownsLock, lockInfo))) return { outcome: "superseded" };
            profiles = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
            if (invalidated(candidate.id, started) || (update && checks.get(update) !== check) ||
                profiles.find((entry) => entry.id === candidate.id) !== current ||
                (current && !isProfileFileCurrent(current)) || !isProfileFileCurrent(candidate)) {
                return { outcome: "superseded" };
            }
        }
        pending = undefined;
        cancelVerification(fileName);
        candidate.fileName = fileName;
        if (!refreshProfileFileRevision(candidate)) {
            yield* spawnTyped(reconcileProfiles);
            return { outcome: "superseded" };
        }
        const [selected] = selectProfileVersion(profiles, candidate);
        if (check) {
            checks.delete(update);
            check.profile = candidate;
            check.validators = undefined;
            checks.set(candidate, check);
        }
        yield* putTyped(customizationActions.provisioning.build(selected, []));
        // Verification of unrelated files must not hold the manual activation lock.
        yield* spawnTyped(reconcileProfiles);
        if (invalidated(candidate.id, started)) return { outcome: "superseded" };
        const profile = yield* selectTyped((state: ICommonRootState) =>
            state.customization.provision.find(({ id }) => id === candidate.id));
        if (update && profile !== candidate) return { outcome: "superseded" };
        return { outcome: "updated", profile, validators: download.validators };
    } finally {
        if (pending !== undefined) {
            // Cancellation can leave a rename or ZIP read in flight until the aborted operation settles.
            const discard = () => {
                try {
                    if (isProfileDirectory(customizationWellKnownFolder)) fs.rmSync(stagedPath, { force: true });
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
    if (!remote && path.extname(source).toLowerCase() !== EXT_THORIUM) return;
    const fileName = nanoid(10) + (remote ? "_downloaded_profile.thorium" : "_" + path.basename(source));
    const lock = yield* selectTyped((state: ICommonRootState) => state.customization.lock);
    // Concurrent imports may install independently, but only the lock owner activates.
    const lockInfo: ICustomizationLockInfo = lock.state === "IDLE" ? {
        uuid: nanoid(), fileName, packagePath: path.join(customizationWellKnownFolder, fileName), originHttpUrlOrFilePath: source,
    } : undefined;
    if (lockInfo) yield* putTyped(customizationActions.lock.build(remote ? "DOWNLOAD" : "COPY", lockInfo));
    let activating = false;
    try {
        const { profile } = yield* installProfile(source, undefined, lockInfo);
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

const CHECK_INTERVAL_MS = 10 * 60_000;

export function* updateProfile(
    id: string, trigger: "manual" | "activation" | "retry" = "manual", revision?: string,
): SagaGenerator<TProfileUpdateOutcome | undefined> {
    const { provision, updates, activate } = yield* selectTyped((state: ICommonRootState) => state.customization);
    const installed = provision.find((entry) => entry.id === id);
    if (!canCheckProfileUpdate(installed) || deleting.has(id) || (revision !== undefined && installed.revision !== revision)) return undefined;
    if (trigger !== "manual" && activate.id !== id) return undefined;
    const previous = checks.get(installed);
    if (previous) {
        if (previous.cooldownUntil === undefined) return undefined;
        if (trigger === "activation" && performance.now() < previous.cooldownUntil &&
            updates?.some((item) => item.requestId === previous.requestId)) return undefined;
    }

    // A saga put can be queued behind other triggers. Reserve before publishing progress.
    const started = generation;
    const check: IProfileCheck = { profile: installed, requestId: randomUUID(), validators: previous?.validators };
    checks.set(installed, check);
    const { updateStatus } = customizationActions;
    const checking: IProfileUpdateStatus = { id, revision: installed.revision, requestId: check.requestId, status: "checking" };
    try {
        yield* putTyped(updateStatus.build(checking));
        // A replacement or deletion can also reach the store before the queued put.
        const provisioned = yield* selectTyped((state: ICommonRootState) => state.customization.provision.includes(installed));
        if (!provisioned || invalidated(id, started) || checks.get(installed) !== check) return "superseded";
        let result: IInstallResult;
        let retryable = false;
        try {
            result = yield* installProfile(installed.selfLinkUrl, check);
        } catch (e) {
            debug("Could not check profile", id, e);
            retryable = e instanceof ProfileNetworkError || e instanceof ProfileTimeoutError;
            result = { outcome: e instanceof ProfileTimeoutError ? "timeout" : "unavailable" };
        }

        // This also guards 304s and network failures, which bypass archive verification.
        const current = yield* selectTyped((state: ICommonRootState) => state.customization);
        const { profile } = check;
        if (result.outcome === "superseded" || invalidated(id, started) ||
            checks.get(profile) !== check || !current.provision.includes(profile)) return "superseded";
        try {
            if (!isProfileFileCurrent(profile)) {
                yield* spawnTyped(reconcileProfiles);
                return "superseded";
            }
        } catch (e) {
            debug("Could not inspect installed profile", id, e);
            result = { outcome: "unavailable" };
            retryable = false;
        }

        const { outcome } = result;
        if (outcome === "unchanged" || outcome === "updated") {
            check.validators = installed.selfLinkUrl === profile.selfLinkUrl ? result.validators : undefined;
        }
        check.cooldownUntil = performance.now() + CHECK_INTERVAL_MS;
        const lastChecked = Date.now();
        const retry = retryable && trigger !== "retry" && current.activate.id === id;
        yield* putTyped(updateStatus.build({
            id, requestId: check.requestId, revision: profile.revision, status: "completed", outcome, lastChecked,
            nextRetry: retry ? lastChecked + CHECK_INTERVAL_MS : undefined,
        }));
        return outcome;
    } catch (e) {
        debug("Profile check failed", id, e);
        return "superseded";
    } finally {
        if (check.cooldownUntil === undefined) {
            if (checks.get(check.profile) === check) checks.delete(check.profile);
            yield* putTyped(updateStatus.build({ ...checking, status: "completed", outcome: "superseded" }));
        }
    }
}

export function* deleteProfile(action: customizationActions.deleteProfile.TAction): SagaGenerator<void> {
    if (!action.payload?.id || !action.payload.revision || !action.payload.fileName) return;
    const { id, revision, fileName } = action.payload;
    const profiles = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
    // The watcher may already have replaced the archive shown in Settings.
    const target = profiles.find((entry) => entry.id === id && entry.revision === revision && entry.fileName === fileName);
    if (!target || deleting.has(target.id)) return;
    deleting.add(target.id);
    let checkedAllCopies = false;
    try {
        let current: ICustomizationProfileProvisioned[];
        for (let attempt = 0; ; attempt++) {
            checkedAllCopies = false;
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
                current = yield* selectTyped((state: ICommonRootState) => state.customization.provision);
                if (!isProfileDirectory(customizationWellKnownFolder) || !current.includes(target)) throw new Error("Profile changed during deletion");
                if (!isProfileFileCurrent(target) && fs.lstatSync(path.join(customizationWellKnownFolder, fileName), { throwIfNoEntry: false })) {
                    throw new Error("Profile changed during deletion");
                }
                const archives = [...copies, target];
                for (const profile of archives) {
                    const file = path.join(customizationWellKnownFolder, profile.fileName);
                    if (!isProfileFileCurrent(profile)) {
                        if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new Error("Profile changed during deletion");
                        cancelVerification(profile.fileName);
                        continue;
                    }
                    try {
                        unlinkArchive(profile, archives);
                    } catch (e) {
                        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
                    }
                    cancelVerification(profile.fileName);
                }
                break;
            } catch (error) {
                const delay = profileLockDelay(error, attempt);
                if (!delay) throw error;
                // Copies and the target may have changed while a file was locked.
                yield* delayTyped(delay);
            }
        }
        checks.delete(target);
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

function* watchProfileUpdates() {
    const { activating, checkUpdate, requestActivation, provisioning, updateStatus } = customizationActions;
    const events = yield* actionChannelTyped([activating.ID, checkUpdate.ID, requestActivation.ID, provisioning.ID, updateStatus.ID]);
    try {
        while (true) {
            // Only the active installation can have a pending retry. Keep wall time
            // for display, but measure the remaining delay on the monotonic clock.
            const { activate, provision, updates } = yield* selectTyped((state: ICommonRootState) => state.customization);
            const active = provision.find((profile) => profile.id === activate.id);
            const check = active && checks.get(active);
            const pending = check?.cooldownUntil !== undefined && updates?.find((item) =>
                item.requestId === check.requestId && item.nextRetry !== undefined);
            const action = pending ? (yield* raceTyped({
                event: takeTyped(events),
                due: delayTyped(Math.max(0, Math.ceil(check.cooldownUntil - performance.now()))),
            })).event : yield* takeTyped(events);
            if (!action) {
                if (deleting.has(pending.id)) {
                    yield* putTyped(updateStatus.build({ ...pending, nextRetry: undefined }));
                } else {
                    yield* forkTyped(updateProfile, pending.id, "retry" as const, pending.revision);
                }
            } else if (action.type === checkUpdate.ID) {
                const payload = (action as customizationActions.checkUpdate.TAction).payload;
                if (typeof payload?.id === "string" && typeof payload.revision === "string" && payload.revision) {
                    yield* forkTyped(updateProfile, payload.id, "manual" as const, payload.revision);
                }
            } else if (action.type === activating.ID) {
                yield* forkTyped(updateProfile, (action as customizationActions.activating.TAction).payload.id, "activation" as const);
            } else if (action.type === requestActivation.ID) {
                const payload = (action as customizationActions.requestActivation.TAction).payload;
                if (payload?.startup === true && typeof payload.id === "string" &&
                    (yield* selectTyped((state: ICommonRootState) => state.customization.lock.state)) === "IDLE") {
                    yield* forkTyped(updateProfile, payload.id, "activation" as const);
                }
            } else if (action.type === provisioning.ID) {
                // Redux can prune changed revisions, but only main can distinguish
                // two installations with identical content. Clear both windows by request ID.
                const current = yield* selectTyped((state: ICommonRootState) => state.customization);
                for (const status of current.updates ?? []) {
                    const installed = current.provision.find((profile) => profile.id === status.id);
                    if (checks.get(installed)?.requestId !== status.requestId) {
                        yield* putTyped(updateStatus.build({ ...status, status: "completed", outcome: "superseded" }));
                    }
                }
            }
        }
    } finally {
        events.close();
    }
}

function* requestActivation(action: customizationActions.requestActivation.TAction) {
    if (action.payload?.startup !== false || typeof action.payload.id !== "string") return;
    const { id } = action.payload;
    const { lock, provision } = yield* selectTyped((state: ICommonRootState) => state.customization);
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
        spawnTyped(function* () {
            yield* raceTyped({ updates: callTyped(watchProfileUpdates), shutdown: takeTyped(SHUTDOWN) });
        }),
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
    ]);
}
