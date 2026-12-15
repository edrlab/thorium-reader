// ==LICENSE-BEGIN==
// Copyright 2026 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import * as React from "react";

export function ProfileDocument({ content }: { content: DocumentFragment }) {
    // Keep the sanitized nodes out of the HTML parser and preserve focus on unrelated renders.
    const mount = React.useCallback((host: HTMLDivElement | null) => {
        if (host) host.replaceChildren(content.cloneNode(true));
    }, [content]);
    return <div ref={mount} />;
}
