// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import type { ICustomizationLink } from "readium-desktop/common/readium/customization/manifest";

export interface ILogoDisplayArea {
    /** Container size in CSS pixels. */
    width: number;
    height: number;
    devicePixelRatio: number;
}

// Absorbs floating-point noise, for example 200 * 1.1 / 220 > 1.
const EPSILON = 1e-6;

const isPositive = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0;

const isSvg = ({ type, href }: ICustomizationLink) =>
    type ? /^image\/svg\+xml\s*(;|$)/i.test(type) : /\.svg$/i.test(href);

/**
 * Select the `rel="logo"` image that best matches the display area: closest aspect ratio first,
 * then the smallest image that does not need upscaling, otherwise the largest one available.
 * Manifest order breaks ties. Images without a valid declared size cannot be scored:
 * the first logo is used when no candidate declares one.
 */
export function selectProfileLogo(
    images: ICustomizationLink[] | undefined,
    area: ILogoDisplayArea,
): ICustomizationLink | undefined {
    const logos = images?.filter((image) => image?.rel === "logo") ?? [];
    const sized = logos.filter(({ width, height }) => isPositive(width) && isPositive(height));
    if (!sized.length || ![area.width, area.height, area.devicePixelRatio].every(isPositive)) {
        return logos[0];
    }

    const targetRatio = area.width / area.height;
    const candidates = sized.map((image) => ({
        image,
        ratioScore: Math.abs(Math.log(image.width / image.height / targetRatio)),
        // Factor applied to the image by "object-fit: contain", in device pixels.
        scale: isSvg(image) ? 1 : Math.min(
            area.width * area.devicePixelRatio / image.width,
            area.height * area.devicePixelRatio / image.height,
        ),
    }));

    const bestRatioScore = Math.min(...candidates.map(({ ratioScore }) => ratioScore));
    const closest = candidates.filter(({ ratioScore }) => ratioScore - bestRatioScore <= EPSILON);

    return closest.reduce((best, candidate) => {
        const bestFills = best.scale <= 1 + EPSILON;
        const candidateFills = candidate.scale <= 1 + EPSILON;
        if (bestFills !== candidateFills) {
            return candidateFills ? candidate : best;
        }
        const improvement = candidateFills ? candidate.scale - best.scale : best.scale - candidate.scale;
        return improvement > EPSILON ? candidate : best;
    }).image;
}
