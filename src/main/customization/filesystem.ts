// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { lstatSync } from "node:fs";

// Never treat a link or Windows junction as the managed archive directory.
export function isProfileDirectory(folder: string): boolean {
    return lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() === true;
}

const retryDelays = [100, 300, 900];

export function profileLockDelay(error: unknown, attempt: number): number | undefined {
    const code = (error as NodeJS.ErrnoException)?.code;
    return code === "EBUSY" || code === "EACCES" || code === "EPERM" ? retryDelays[attempt] : undefined;
}
