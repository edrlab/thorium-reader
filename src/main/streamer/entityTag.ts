// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

// https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.2
// `etag` is a strong entity tag, quotes included.
export function matchesIfNoneMatch(requestHeaders: Record<string, string>, etag: string): boolean {
    // Fetch lowercases header names, Electron's older stream protocol API keeps the sender's case.
    const name = Object.keys(requestHeaders).find((key) => key.toLowerCase() === "if-none-match");
    const value = name ? requestHeaders[name].trim() : "";
    if (value === "*") {
        return true;
    }
    // Weak comparison: the W/ prefix is ignored. A quoted tag can contain commas, so the list is not split on them.
    return value.match(/"[^"]*"/g)?.includes(etag) ?? false;
}
