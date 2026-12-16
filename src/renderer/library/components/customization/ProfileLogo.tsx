// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import { profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import { selectProfileLogo } from "readium-desktop/common/readium/customization/selectProfileLogo";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";

export function ProfileLogo({ profile }: { profile: ICustomizationProfileProvisioned }) {
    const ref = React.useRef<HTMLImageElement>(null);
    const [size, setSize] = React.useState<{ width: number; height: number }>();
    const [density, setDensity] = React.useState(window.devicePixelRatio);
    const { images } = profile.presentation;
    const multiple = images.filter((image) => image.rel === "logo").length > 1;

    React.useLayoutEffect(() => {
        if (!multiple) return undefined;
        const element = ref.current;
        setSize(element.getBoundingClientRect());
        setDensity(window.devicePixelRatio);
        const observer = new ResizeObserver(([entry]) => setSize(entry.contentRect));
        observer.observe(element);
        return () => observer.disconnect();
    }, [multiple]);

    React.useEffect(() => {
        if (!multiple) return undefined;
        // Moving the window between screens can change the resolution without resizing the logo.
        const query = window.matchMedia(`(resolution: ${density}dppx)`);
        const update = () => setDensity(window.devicePixelRatio);
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, [multiple, density]);

    let src = profile.logoUrl;
    if (multiple) {
        const logo = size && selectProfileLogo(images, size.width, size.height, density);
        src = logo && profileAssetUrl(profileBaseUrl(profile.id, profile.revision), logo.href);
    }
    return <img ref={ref} src={src} alt="" style={{ objectFit: "contain" }} />;
}
