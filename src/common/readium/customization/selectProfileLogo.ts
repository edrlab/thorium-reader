// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { ICustomizationLink } from "./manifest";

export function selectProfileLogo(
    images: readonly ICustomizationLink[], containerWidth: number, containerHeight: number, devicePixelRatio: number,
): ICustomizationLink | undefined {
    const logos = images?.filter((image) => image.rel === "logo") ?? [];
    if (logos.length < 2 || !Number.isFinite(containerWidth) || !Number.isFinite(containerHeight) ||
        containerWidth <= 0 || containerHeight <= 0) return logos[0];

    const density = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
    let best = logos[0];
    let bestCoverage = 0;
    let bestPenalty = Infinity;
    for (const logo of logos) {
        const { width, height, type, href } = logo;
        if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) continue;

        // The fraction of the box covered by object-fit: contain is symmetric for wider and narrower logos.
        const x = containerWidth * height;
        const y = containerHeight * width;
        const coverage = Math.min(x, y) / Math.max(x, y);
        const svg = type ? /^image\/svg\+xml(?:\s*;|$)/i.test(type) : /\.svg$/i.test(href);
        const scale = Math.min(containerWidth * density / width, containerHeight * density / height);
        // Downscaling costs less than 1, upscaling costs more than 1, and SVG wins even over an exact raster match.
        const penalty = svg ? -1 : scale <= 1 ? 1 - scale : scale;
        if (coverage > bestCoverage || (coverage === bestCoverage && penalty < bestPenalty)) {
            best = logo;
            bestCoverage = coverage;
            bestPenalty = penalty;
        }
    }
    return best;
}
