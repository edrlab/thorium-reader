// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";
import { profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import type { ICustomizationProfileProvisioned } from "readium-desktop/common/redux/states/customization";
import { ILogoDisplayArea, selectProfileLogo } from "../../customization/logo";

interface IProps {
    profile: Pick<ICustomizationProfileProvisioned, "id" | "revision" | "presentation">;
}

export const ProfileLogo: React.FC<IProps> = ({ profile }) => {
    const containerRef = React.useRef<HTMLDivElement>(null);
    const [area, setArea] = React.useState<ILogoDisplayArea | undefined>(undefined);

    // Layout effect: the container is measured before the first paint.
    React.useLayoutEffect(() => {
        const measure = () => {
            const { width, height } = containerRef.current.getBoundingClientRect();
            const devicePixelRatio = window.devicePixelRatio;
            setArea((previous) =>
                previous?.width === width && previous.height === height && previous.devicePixelRatio === devicePixelRatio
                    ? previous
                    : { width, height, devicePixelRatio });
        };
        measure();

        const resizeObserver = new ResizeObserver(measure);
        resizeObserver.observe(containerRef.current);

        // Zooming or moving to another display can change the pixel ratio without resizing the container.
        // The query only matches the current ratio, so it is renewed after each change.
        let resolutionQuery: MediaQueryList;
        const watchResolution = () => {
            resolutionQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
            resolutionQuery.addEventListener("change", onResolutionChange, { once: true });
        };
        const onResolutionChange = () => {
            measure();
            watchResolution();
        };
        watchResolution();

        return () => {
            resizeObserver.disconnect();
            resolutionQuery.removeEventListener("change", onResolutionChange);
        };
    }, []);

    const logo = area ? selectProfileLogo(profile.presentation.images, area) : undefined;

    return (
        <div ref={containerRef} className="logo" style={{ height: "60px", width: "calc(100% - 20px)", margin: " 20px auto 0", display: "flex", justifyContent: "center" }}>
            {logo ? <img src={profileAssetUrl(profileBaseUrl(profile.id, profile.revision), logo.href)} alt="" style={{ objectFit: "contain", height: "100%", width: "100%" }} /> : <></>}
        </div>
    );
};
