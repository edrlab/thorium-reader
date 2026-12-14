// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import debug_ from "debug";
import { injectable } from "inversify";
import lunr from "lunr";
import { posix } from "node:path";
import { storedProfileAssetIdentity } from "readium-desktop/common/readium/customization/profileUrl";
import { ok } from "readium-desktop/common/utils/assert";
import { PublicationView } from "readium-desktop/common/views/publication";
import {
    PublicationDocument, PublicationDocumentWithoutTimestampable,
} from "readium-desktop/main/db/document/publication";
import { diMainGet } from "readium-desktop/main/di";
import { publicationActions } from "readium-desktop/main/redux/actions";
import { aboutFilteredDocs } from "readium-desktop/main/tools/filter";
import { Unsubscribe } from "redux";

import lunrde from "lunr-languages/lunr.de";
import lunrfr from "lunr-languages/lunr.fr";
import lunrmulti from "lunr-languages/lunr.multi";
import lunrstemmer from "lunr-languages/lunr.stemmer.support";
import { convertMultiLangStringToLangString } from "readium-desktop/common/language-string";

const debug = debug_("readium-desktop:main:db:repository:publication");

lunrstemmer(lunr);
lunrfr(lunr);
lunrde(lunr);
lunrmulti(lunr);

function sameProfileEntry(current: string, stored: string): boolean {
    const previous = storedProfileAssetIdentity(stored);
    if (!previous) return false;
    const asset = storedProfileAssetIdentity(current);
    return !!asset && asset.id === previous.id &&
        posix.normalize(asset.entry).normalize("NFC") === posix.normalize(previous.entry).normalize("NFC");
}

@injectable()
export class PublicationRepository {

    public async save(document: PublicationDocumentWithoutTimestampable): Promise<PublicationDocument> {
        debug("Publication SAVE: ", document);

        const pubAction = publicationActions.addPublication.build(document);
        const id = pubAction.payload[0]?.identifier;

        const store = diMainGet("store");
        let unsub: Unsubscribe;
        const p = new Promise<PublicationDocument>(
            (res, rej) => (unsub = store.subscribe(() => {
                debug("Publication SAVE store.subscribe ", id);

                // Logically this check is non-sensical, because save() should never be called for removed publications.
                // This is for safeguard consistency with usages of `store.getState().publication.db[document.identifier]`
                // (i.e. direct library access, not via the `findAll()` variants)
                const o = store.getState().publication.db[document.identifier];
                if (o && !o.removedButPreservedToAvoidReMigration) {
                    debug("Publication SAVE store.subscribe RESOLVE");
                    if (unsub) {
                        unsub();
                    }
                    res(o);
                    return;
                }

                debug("Publication SAVE store.subscribe PROMISE REJECT? ", id, " ?!".repeat(1000));
                if (unsub) {
                    unsub();
                }
                rej("!!?? PUBLICATION SAVE() o && !o.removedButPreservedToAvoidReMigration");

                // TODO: Promise 'p' can possibly never resolve or reject
                // (i.e. if the reducer associated with the 'addPublication' action somehow fails to insert in the publication store),
                // consequently consumers of save() (e.g. Redux Saga) can hang forever and cause the Unsubscribe memory leak
                //
                // More importantly: Promise 'p' forever remains unresolved
                // when the pub identifier is found (i.e. was successfully added) but the flag 'removedButPreservedToAvoidReMigration' is true
            })));

        debug("Publication SAVE action: ", id, pubAction);
        store.dispatch(pubAction);

        return p.finally(() => {
            debug("Publication SAVE finally unsub?: ", id, unsub ? "true" : "false");
        });
    }

    public async delete(identifier: string): Promise<void> {
        debug("Publication DELETE: ", identifier);

        const store = diMainGet("store");

        let unsub: Unsubscribe;
        const p = new Promise<void>(
            (res) => (unsub = store.subscribe(() => {
                debug("Publication DELETE store.subscribe ", identifier);

                const o = store.getState().publication.db[identifier];
                if (!o || o.removedButPreservedToAvoidReMigration) {
                    debug("Publication DELETE store.subscribe RESOLVE");
                    if (unsub) {
                        unsub();
                    }
                    res();
                    return;
                }
                debug("Publication DELETE store.subscribe PROMISE STALLED? ", identifier, " ?!".repeat(1000));

                // TODO: Promise 'p' can possibly never resolve or reject
                // (i.e. if the reducer associated with the 'deletePublication' action somehow fails to insert in the publication store),
                // consequently consumers of delete() (e.g. Redux Saga) can hang forever and cause the Unsubscribe memory leak
                //
                // More importantly: Promise 'p' forever remains unresolved
                // when the feed identifier is found or the flag 'removedButPreservedToAvoidReMigration' is false
                // (in other words, pub not successfully deleted)
            })));

        const deletePublicationAction = publicationActions.deletePublication.build(identifier);
        debug("Publication DELETE action: ", identifier, deletePublicationAction);
        store.dispatch(deletePublicationAction);

        await p.finally(() => {
            debug("Publication DELETE finally unsub?: ", identifier, unsub ? "true" : "false");
        });
    }

    public async get(identifier: string): Promise<PublicationDocument | undefined> {

        const store = diMainGet("store");
        const state = store.getState();

        const pub = state.publication.db[identifier];
        if (pub?.removedButPreservedToAvoidReMigration) {
            return undefined;
        }
        return pub;
    }

    public findAll(): PublicationDocument[] {

        const store = diMainGet("store");
        const state = store.getState();

        // use this to troubleshoot corrupted DB from filesystem dump
        // import * as fs from "node:fs";
        // import * as path from "node:path";
        // fs.writeFileSync(path.join(process.cwd(), "db.json"), JSON.stringify(state.publication.db, null, 4), { encoding: "utf8" });

        return Object.values(state.publication.db)
            .filter((v) => !v.removedButPreservedToAvoidReMigration);
    }

    public async findAllSortDesc(): Promise<PublicationDocument[]> {

        const pubs = this.findAll();
        ok(Array.isArray(pubs));
        // WARNING: .sort() is in-place same-array mutation! (not a new array)
        // ... which is fine because findAll() creates a local array instance
        const docsSorted = pubs.sort((a,b) => b.createdAt - a.createdAt);

        return docsSorted;
    }

    public async findByHashId(hash: string): Promise<PublicationDocument | undefined> {

        const pubs = this.findAll();
        ok(Array.isArray(pubs));
        const pub = pubs.find((f) => f.hash === hash);
        return pub;
    }

    public async findByTag(tag: string): Promise<PublicationDocument[]> {

        const pubs = this.findAll();
        ok(Array.isArray(pubs));
        const pubsFiltered = pubs.filter((f) => f.tags.includes(tag));
        return pubsFiltered;
    }

    public async findByTitle(title: string): Promise<PublicationDocument[]> {

        const pubs = this.findAll();
        ok(Array.isArray(pubs));
        const pubsFiltered = pubs.filter((f) => f.title === title);
        return pubsFiltered;
    }

    public async findByPublicationIdentifier(publicationIdentifier: string): Promise<PublicationDocument> {

        const pubs = this.findAll();
        ok(Array.isArray(pubs));
        const pub = pubs.find((f) => f.identifier === publicationIdentifier);
        return pub;
    }

    public findByOpdsPublication(
        url: string, type: string, identifier: string, selfLinkUrl: string, profileAssetDigest?: string,
    ): PublicationDocument[] {
        if (!url || !(identifier || selfLinkUrl)) return [];
        const pubs = this.findAll();
        ok(Array.isArray(pubs));
        const sameUrl = (current: string, stored: string) =>
            current === stored || (!!profileAssetDigest && sameProfileEntry(current, stored));
        const matches = pubs.filter(({ opdsPublication: source }) => {
            if (!source || source.type !== type || !sameUrl(url, source.url)) return false;
            return (identifier && source.identifier === identifier) || (selfLinkUrl && sameUrl(selfLinkUrl, source.selfLinkUrl));
        });
        // Fall back to the legacy identity only when there is no recorded digest for this book.
        if (profileAssetDigest && matches.some((pub) => pub.opdsPublication.profileAssetDigest)) {
            return matches.filter((pub) => pub.opdsPublication.profileAssetDigest === profileAssetDigest);
        }
        return matches;
    }

    public async searchByTitleAndAuthor(titleOrAuthor: string): Promise<PublicationDocument[]> {

        try {

            const store = diMainGet("store");
            const state = store.getState();

            const pubs = Object.values(state.publication.db)
                .filter((v) => !v.removedButPreservedToAvoidReMigration);

            const publicationViewConverter = diMainGet("publication-view-converter");
            const pubViews: PublicationView[] = [];
            for (const pub of pubs) {
                pubViews.push(await publicationViewConverter.convertDocumentToView(pub));
            }

            const indexer = lunr(function (this: any) {

                try {
                    this.use((lunr as any).multiLanguage("en", "fr", "de"));
                } catch (e) {
                    console.log("lunr multilang not available", e);
                }

                this.field("title", { boost: 10 });
                this.field("author", { boost: 5 });
                // this.setRef("id");

                const docs = pubViews.map((v) => ({
                    id: v.identifier,
                    title: v.documentTitle,
                    author:
                        // v.authors.join(" ")
                        v.authorsLangString.reduce<string>((prev, textObj) => {
                            const pubLangs = v.languages;
                            const pubLang = pubLangs ? pubLangs[0] : undefined; // TODO: OPF xml:lang on title meta is actually the lang, not the declared pub lang(s)!
                            const textObj_ = pubLang && typeof textObj === "string" ? { [pubLang]: textObj } : textObj;
                            const textLangStr = convertMultiLangStringToLangString(textObj_, state.i18n.locale);
                            // const textLang = textLangStr && textLangStr[0] ? textLangStr[0].toLowerCase() : "";
                            // const textIsRTL = langStringIsRTL(textLang);
                            const textStr = textLangStr && textLangStr[1] ? textLangStr[1] : "";

                            return prev ? `${prev} ${textStr}` : textStr;
                        }, "")
                    ,
                }));

                docs.forEach((v) => {
                    this.add(v);
                });
            });

            const res = indexer.search(titleOrAuthor);
            if (!res) {
                return [];
            }

            ok(Array.isArray(res));
            const docs = res
                .map((v: any) => pubs.find((f) => v.ref === f.identifier))
                .filter((v) => !!v);

            return docs;

        } catch (e) {

            console.log("####");
            console.log("searchByTitle error ", e);
            console.log("####");

            return [];
        }
    }

    /** Returns all publication tags */
    public async getAllTags(): Promise<string[]> {

        const pubs = aboutFilteredDocs(this.findAll());
        ok(Array.isArray(pubs));
        const tags: string[] = [];

        for (const doc of pubs) {
            for (const tag of doc.tags) {
                if (tags.indexOf(tag) >= 0) {
                    continue;
                }

                tags.push(tag);
            }
        }

        // Sort asc
        // WARNING: .sort() is in-place same-array mutation! (not a new array)
        // ... which is fine because this is a local array instance (stack)
        tags.sort();
        return tags;
    }
}
