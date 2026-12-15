// ==LICENSE-BEGIN==
// Copyright 2017 European Digital Reading Lab. All rights reserved.
// Licensed to the Readium Foundation under one or more contributor license agreements.
// Use of this source code is governed by a BSD-style license
// that can be found in the LICENSE file exposed on Github (readium) in the project repository.
// ==LICENSE-END==

import { describe, expect, it, jest } from "@jest/globals";
import { profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import { PublicationDocument } from "readium-desktop/main/db/document/publication";
import { PublicationRepository } from "readium-desktop/main/db/repository/publication";

jest.mock("inversify", () => ({
    injectable: () => (target: unknown) => target,
}));
jest.mock("readium-desktop/main/tools/filter", () => ({
    aboutFilteredDocs: (documents: unknown[]) => documents,
}));

const importedPublication = {
    identifier: "local-publication-id",
    opdsPublication: {
        url: "https://example.com/publication.epub",
        type: "application/epub+zip",
        identifier: "work-id",
        selfLinkUrl: "https://example.com/publication.json",
    },
} as PublicationDocument;

describe("PublicationRepository.findByOpdsPublication", () => {
    const createRepository = () => {
        const repository = new PublicationRepository();
        jest.spyOn(repository, "findAll").mockReturnValue([importedPublication]);
        return repository;
    };

    it("finds the imported acquisition link by URL and media type", () => {
        const repository = createRepository();

        expect(
            repository.findByOpdsPublication(
                importedPublication.opdsPublication.url,
                importedPublication.opdsPublication.type,
                importedPublication.opdsPublication.identifier,
                importedPublication.opdsPublication.selfLinkUrl,
            ),
        ).toEqual([importedPublication]);
    });

    it("does not attach the publication to another format with the same URL", () => {
        const repository = createRepository();

        expect(
            repository.findByOpdsPublication(
                importedPublication.opdsPublication.url,
                "application/pdf",
                importedPublication.opdsPublication.identifier,
                importedPublication.opdsPublication.selfLinkUrl,
            ),
        ).toEqual([]);
    });

    it("does not attach the publication to another acquisition with the same media type", () => {
        const repository = createRepository();

        expect(
            repository.findByOpdsPublication(
                "https://example.com/publication.pdf",
                importedPublication.opdsPublication.type,
                importedPublication.opdsPublication.identifier,
                importedPublication.opdsPublication.selfLinkUrl,
            ),
        ).toEqual([]);
    });

    it("matches legacy profile entries by profile and normalized filename, preferring a verified book digest", () => {
        const repository = createRepository();
        const id = "urn:profile:books";
        const entry = "books/café.epub";
        const digest = "d".repeat(64);
        const legacyUrl = (file: string) => "thoriumhttps://0.0.0.0/custom-profile-zip/" +
            [id, file].map((value) => encodeURIComponent(Buffer.from(value).toString("base64"))).join("/");
        const type = "application/epub+zip";
        const legacy = { ...importedPublication, opdsPublication: {
            type, url: legacyUrl("./" + entry.normalize("NFD")), selfLinkUrl: legacyUrl("./book.json"),
        } };
        const previous = profileBaseUrl(id, "a".repeat(64));
        const current = profileBaseUrl(id, "b".repeat(64));
        const url = profileAssetUrl(current, entry);
        const self = profileAssetUrl(current, "book.json");
        jest.mocked(repository.findAll).mockReturnValue([legacy]);
        expect(repository.findByOpdsPublication(url, type, undefined, self, digest)).toEqual([legacy]);
        expect(repository.findByOpdsPublication(url, type, undefined, self)).toEqual([]);
        for (const other of [profileAssetUrl(current, "other.epub"), profileAssetUrl(profileBaseUrl("urn:other", "b".repeat(64)), entry)]) {
            expect(repository.findByOpdsPublication(other, type, undefined, self, digest)).toEqual([]);
        }
        const verified = { ...legacy, identifier: "updated", opdsPublication: {
            type, url: profileAssetUrl(previous, entry), selfLinkUrl: profileAssetUrl(previous, "book.json"), profileAssetDigest: digest,
        } };
        jest.mocked(repository.findAll).mockReturnValue([legacy, verified]);
        expect(repository.findByOpdsPublication(url, type, undefined, self, digest)).toEqual([verified]);
        expect(repository.findByOpdsPublication(url, type, undefined, self, "e".repeat(64))).toEqual([]);
    });
});
