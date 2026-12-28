// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { zipHasEntry } from "@r2-shared-js/_utils/zipHasEntry";
import { Publication as R2Publication } from "@r2-shared-js/models/publication";
import { Link } from "@r2-shared-js/models/publication-link";
import { IZip } from "@r2-utils-js/_utils/zip/zip";

// ZIP keys are matched exactly, the other spelling is only a fallback for when the requested one is absent.
export async function resolveZipEntryName(zip: IZip, requestedPath: string): Promise<string | undefined> {
    for (const entryName of new Set([requestedPath, requestedPath.normalize("NFC"), requestedPath.normalize("NFD")])) {
        if (await zipHasEntry(zip, entryName, undefined)) {
            return entryName;
        }
    }
    return undefined;
}

function findLinkRecursive(links: Link[] | undefined, matches: (href: string) => boolean): Link | undefined {
    for (const link of links || []) {
        const found = matches(link.Href) ? link :
            findLinkRecursive(link.Children, matches) || findLinkRecursive(link.Alternate, matches);
        if (found) {
            return found;
        }
    }
    return undefined;
}

export function findDeclaredLink(publication: R2Publication, zip: IZip, entryName: string): Link | undefined {
    const find = (matches: (href: string) => boolean) =>
        findLinkRecursive(publication.Resources, matches) ||
        findLinkRecursive(publication.Spine, matches) ||
        findLinkRecursive(publication.Links, matches);

    const nfcName = entryName.normalize("NFC");
    return find((href) => href === entryName) ||
        // Both sides are normalized to NFC, so an href in NFD or in mixed spelling matches here too.
        // An href in the other spelling must not have a ZIP entry of its own.
        // zipHasEntry() is async and this callback is not. All it would add here is hasEntryAsync(), which no current zip class has.
        find((href) => href?.normalize("NFC") === nfcName && !zip.hasEntry(href));
}
