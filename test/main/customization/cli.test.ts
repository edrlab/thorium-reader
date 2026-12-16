import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { getEventListeners } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import { runSaga } from "redux-saga";
import * as yauzl from "yauzl";
import { ZipFile } from "yazl";
import type { ICustomizationManifest } from "readium-desktop/common/readium/customization/manifest";
import { parseProfileAssetUrl, profileAssetUrl, profileBaseUrl } from "readium-desktop/common/readium/customization/profileUrl";
import { OpdsFeedViewConverter } from "readium-desktop/main/converter/opds";
import type { PublicationDocument } from "readium-desktop/main/db/document/publication";
import { PublicationRepository } from "readium-desktop/main/db/repository/publication";
import { buildOpdsPublicationDocumentPatch } from "readium-desktop/main/tools/publicationDocument";

jest.mock("inversify", () => ({
    inject: () => (): void => undefined,
    injectable: () => (target: unknown) => target,
}));
jest.mock("readium-desktop/main/tools/filter", () => ({}));

async function readEntries(file: string): Promise<Map<string, Buffer>> {
    return new Promise((resolve, reject) => {
        yauzl.open(file, { lazyEntries: true }, (error, zip) => {
            if (error) return reject(error);
            const entries = new Map<string, Buffer>();
            zip.on("error", reject);
            zip.on("end", () => resolve(entries));
            zip.on("entry", (entry: yauzl.Entry) => {
                zip.openReadStream(entry, (streamError, stream) => {
                    if (streamError) return reject(streamError);
                    const chunks: Buffer[] = [];
                    stream.on("error", reject);
                    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
                    stream.on("end", () => {
                        entries.set(entry.fileName, Buffer.concat(chunks));
                        zip.readEntry();
                    });
                });
            });
            zip.readEntry();
        });
    });
}

async function writeEntries(file: string, entries: Iterable<[string, Buffer]>) {
    const zip = new ZipFile();
    for (const [name, data] of entries) zip.addBuffer(data, name, { compress: false });
    const completion = pipeline(zip.outputStream, fs.createWriteStream(file));
    zip.end();
    await completion;
}

describe("standalone customization profile CLI", () => {
    let root: string;
    let cli: string;
    let privateKeyFile: string;
    let publicKeyFile: string;
    let publicPem: string;
    let otherPublicKeyFile: string;
    let directory: string;
    let input: string;
    let output: string;
    let manifest: ICustomizationManifest;
    const repository = new PublicationRepository();
    const converter = new OpdsFeedViewConverter();
    Object.assign(converter, {
        publicationRepository: repository,
        store: { getState: () => ({ i18n: { locale: "en" } }) },
    });

    beforeAll(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-profile-standalone-"));
        cli = path.join(root, "thorium-profile.cjs");
        execFileSync(process.execPath, [path.resolve("projects/customization-profile-cli/build.mjs"), cli]);
        fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }));
        const pair = generateKeyPairSync("ec", {
            namedCurve: "secp521r1",
            privateKeyEncoding: { type: "pkcs8", format: "pem" },
            publicKeyEncoding: { type: "spki", format: "pem" },
        });
        publicPem = pair.publicKey;
        privateKeyFile = path.join(root, "private key.pem");
        publicKeyFile = path.join(root, "public key.pem");
        fs.writeFileSync(privateKeyFile, pair.privateKey);
        fs.writeFileSync(publicKeyFile, pair.publicKey);
        otherPublicKeyFile = path.join(root, "other-public.pem");
        fs.writeFileSync(
            otherPublicKeyFile,
            generateKeyPairSync("ec", {
                namedCurve: "secp521r1",
            }).publicKey.export({ type: "spki", format: "pem" }),
        );
    });

    beforeEach(() => {
        jest.spyOn(repository, "findAll").mockReturnValue([]);
        directory = fs.mkdtempSync(path.join(root, "case-"));
        input = path.join(directory, "profile with spaces");
        fs.mkdirSync(input);
        output = path.join(directory, "signed profile.thorium");
        manifest = JSON.parse(
            fs.readFileSync(path.resolve("test/customization/profile/thorium_university_press/manifest.json"), "utf8"),
        );
        manifest.images = [];
        manifest.links = [];
        manifest.publications = [];
    });

    afterAll(() => {
        if (root) fs.rmSync(root, { recursive: true, force: true });
    });

    function run(...args: string[]) {
        return spawnSync(process.execPath, [cli, ...args], {
            cwd: directory,
            encoding: "utf8",
            timeout: 10000,
            env: {
                ...process.env,
                NODE_PATH: "",
                NODE_OPTIONS: "",
                __TH__CUSTOMIZATION_PROFILE_PRIVATE_KEY__: "must not be used",
                __TH__CUSTOMIZATION_PROFILE_PUB_KEY__: "must not be used",
            },
        });
    }

    function pack(destination = output, ...options: string[]) {
        fs.writeFileSync(path.join(input, "manifest.json"), JSON.stringify(manifest));
        return run(
            "pack",
            ...options,
            "--input",
            input,
            "--output",
            destination,
            "--private-key",
            privateKeyFile,
            "--public-key",
            publicKeyFile,
        );
    }

    it.each([false, true])("packs v3.5.1 profiles with resources=%s only on explicit request", async (resources) => {
        manifest.contentHashAlgorithm = "sha256-v1";
        if (resources) {
            manifest.images = [{ href: "z" }, { href: "a" }];
            fs.writeFileSync(path.join(input, "a"), "123456789");
            fs.writeFileSync(path.join(input, "z"), "");
        }
        const result = pack(output, "--legacy");
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
        const entries = await readEntries(output);
        expect([...entries.keys()]).toEqual(resources ? ["a", "z", "manifest.json"] : ["manifest.json"]);
        const { signature, ...payload } = JSON.parse(entries.get("manifest.json").toString("utf8"));
        expect(payload).not.toHaveProperty("contentHashAlgorithm");
        expect(payload.contentHash).toBe(createHash("sha1").update(resources ? "|cbf43926|0|" : "|").digest("hex"));
        expect(signature.key).toBe(publicPem);
        expect(signature.algorithm).toBe("https://www.w3.org/2008/xmlsec/namespaces.html#ECKeyValue");
        expect(verify("sha256", Buffer.from(JSON.stringify(payload)), publicPem, Buffer.from(signature.value, "hex"))).toBe(true);
    });

    it("runs outside the repository and produces a reader-compatible signed archive", async () => {
        fs.mkdirSync(path.join(input, "images"));
        const resource = Buffer.from("<svg>é</svg>");
        fs.writeFileSync(path.join(input, "images", "café logo.svg"), resource);
        fs.writeFileSync(path.join(input, "unreferenced.txt"), "unused");
        manifest.images = [{ href: "./images/café logo.svg" }];
        manifest.links = [{ href: "https://example.org/catalog", properties: {} }];

        const result = pack();
        expect(result.stderr).toBe("");
        expect(result.status).toBe(0);
        expect(result.stdout).toContain(`OUTPUT= ${output}`);
        const entries = await readEntries(output);
        expect([...entries.keys()]).toEqual(["images/café logo.svg", "manifest.json"]);
        expect(entries.get("images/café logo.svg")).toEqual(resource);
        const signed = JSON.parse(entries.get("manifest.json").toString("utf8")) as ICustomizationManifest;
        expect(signed.signature.key).toBe(publicPem);
        expect(signed.contentHashAlgorithm).toBe("sha256-v1");
        const { signature: proof, ...payload } = signed;
        const signature = Buffer.from(proof.value, "hex");
        expect(verify("sha256", Buffer.from(JSON.stringify(payload)), publicPem, signature)).toBe(true);
        const changed = { ...payload, contentHashAlgorithm: "sha256-v2" };
        expect(verify("sha256", Buffer.from(JSON.stringify(changed)), publicPem, signature)).toBe(false);
        const name = Buffer.from("images/café logo.svg");
        const length = Buffer.alloc(4);
        length.writeUInt32BE(name.length);
        expect(signed.contentHash).toBe(
            createHash("sha256")
                .update(length)
                .update(name)
                .update(createHash("sha256").update(resource).digest())
                .digest("hex"),
        );
        const verified = run("verify", "--input", output, "--public-key", publicKeyFile);
        expect(verified.stderr).toBe("");
        expect(verified.status).toBe(0);
        expect(verified.stdout).toContain("VERIFIED=");
    });

    it("signs manifest-only profiles using SHA-256 of the empty resource set", async () => {
        expect(pack().status).toBe(0);
        const entries = await readEntries(output);
        const signed = JSON.parse(entries.get("manifest.json").toString("utf8")) as ICustomizationManifest;
        expect(signed.contentHashAlgorithm).toBe("sha256-v1");
        expect(signed.contentHash).toBe(createHash("sha256").digest("hex"));
        expect(run("verify", "--input", output, "--public-key", publicKeyFile).status).toBe(0);
    });

    it("binds resources to their names independently of ZIP order and compression", async () => {
        manifest.images = [{ href: "a.svg" }, { href: "b.svg" }];
        fs.writeFileSync(path.join(input, "a.svg"), "first");
        fs.writeFileSync(path.join(input, "b.svg"), "second");
        expect(pack().status).toBe(0);
        const entries = await readEntries(output);
        await writeEntries(output, [...entries].reverse());
        expect(run("verify", "--input", output, "--public-key", publicKeyFile).status).toBe(0);

        const renamed = [...entries].map(([name, data]): [string, Buffer] => [
            name === "a.svg" ? "aa.svg" : name, data,
        ]);
        await writeEntries(output, renamed);
        const result = run("verify", "--input", output, "--public-key", publicKeyFile);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("contentHash does not match");
    });

    it("rejects duplicate manifests and resources even when their bytes are identical", async () => {
        manifest.images = [{ href: "café.svg" }];
        fs.writeFileSync(path.join(input, "café.svg"), "same");
        expect(pack().status).toBe(0);
        const entries = await readEntries(output);
        for (const name of ["manifest.json", "café.svg", "cafe\u0301.svg"]) {
            await writeEntries(output, [...entries, [name, entries.get(name.normalize("NFC"))]]);
            const result = run("verify", "--input", output, "--public-key", publicKeyFile);
            expect(result.status).toBe(1);
            expect(result.stderr).toContain("Duplicate ZIP entry");
        }
    });

    function loadProvisioning() {
        jest.doMock("readium-desktop/common/constant", () => ({ USER_DATA_FOLDER: root }));
        jest.doMock("readium-desktop/preprocessor-directives", () => ({ _CUSTOMIZATION_PROFILE_PUB_KEY: publicPem }));
        jest.doMock("../../../src/main/di", () => ({
            diMainGet: () => converter,
        }));
        return jest.requireActual<typeof import("readium-desktop/main/customization/provisioning")>(
            "readium-desktop/main/customization/provisioning",
        );
    }

    it("allows an unsigned draft without a hash identifier only in development provisioning", async () => {
        const { customizationPackageProvisioning, customizationWellKnownFolder } = loadProvisioning();
        const fileName = "draft.thorium";
        const archive = path.join(customizationWellKnownFolder, fileName);
        await writeEntries(archive, [["manifest.json", Buffer.from(JSON.stringify(manifest))]]);
        await expect(customizationPackageProvisioning(fileName)).resolves.toMatchObject({ fileName, id: manifest.identifier });
        expect(run("verify", "--input", archive, "--public-key", publicKeyFile).status).toBe(1);
    });

    it.each([undefined, "sha256-v2", "SHA256-V1", 1])(
        "rejects a correctly signed manifest with contentHashAlgorithm %p in the CLI and development provisioning",
        async (contentHashAlgorithm) => {
            const { customizationPackageProvisioning, customizationWellKnownFolder } = loadProvisioning();
            expect(pack().status).toBe(0);
            const entries = await readEntries(output);
            const { signature, ...payload } = JSON.parse(entries.get("manifest.json").toString("utf8")) as ICustomizationManifest;
            const data = { ...payload, contentHashAlgorithm };
            const value = sign("sha256", Buffer.from(JSON.stringify(data)), fs.readFileSync(privateKeyFile)).toString("hex");
            entries.set("manifest.json", Buffer.from(JSON.stringify({ ...data, signature: { ...signature, value } })));
            const fileName = "algorithm.thorium";
            const archive = path.join(customizationWellKnownFolder, fileName);
            await writeEntries(archive, entries);
            const result = run("verify", "--input", archive, "--public-key", publicKeyFile);
            expect(result.status).toBe(1);
            expect(result.stderr).toContain("contentHashAlgorithm");
            await expect(customizationPackageProvisioning(fileName)).resolves.toMatchObject({
                error: true, message: expect.stringContaining("contentHashAlgorithm"),
            });
        },
    );

    it("reports progress within a compressed resource and cancels a stalled ZIP stream", async () => {
        const { customizationPackageProvisioning, customizationWellKnownFolder } = loadProvisioning();
        const fileName = "progress.thorium";
        fs.writeFileSync(path.join(input, "book.epub"), Buffer.alloc(1024 * 1024, "book"));
        manifest.links = [{ href: "book.epub", properties: {} }];
        expect(pack(path.join(customizationWellKnownFolder, fileName)).status).toBe(0);

        const controller = new AbortController();
        const { signal } = controller;
        const onProgress = jest.fn<() => void>();
        await expect(customizationPackageProvisioning(fileName, { signal, onProgress })).resolves.toMatchObject({
            fileName, id: manifest.identifier,
        });
        // Two directory entries, the manifest and multiple chunks of the publication.
        expect(onProgress.mock.calls.length).toBeGreaterThan(4);
        expect(getEventListeners(signal, "abort")).toHaveLength(0);

        const stalled = new Readable({ read() { controller.abort(); } });
        const open = jest.spyOn(yauzl.ZipFile.prototype, "openReadStreamPromise").mockResolvedValueOnce(stalled);
        try {
            await expect(customizationPackageProvisioning(fileName, { signal })).resolves.toMatchObject({
                error: true, message: expect.stringMatching(/abort/i),
            });
            expect(stalled.destroyed).toBe(true);
            expect(getEventListeners(signal, "abort")).toHaveLength(0);
        } finally {
            open.mockRestore();
        }
    });

    it("answers HEAD from verified profile metadata without reopening the ZIP and verifies ranged GETs", async () => {
        const { customizationPackageProvisioning, customizationWellKnownFolder } = loadProvisioning();
        const { profileAssetResponse } = jest.requireActual<typeof import("readium-desktop/main/streamer/profileAssetResponse")>(
            "readium-desktop/main/streamer/profileAssetResponse",
        );
        const fileName = "headers.thorium";
        const archive = path.join(customizationWellKnownFolder, fileName);
        const data = Buffer.from("<svg>café</svg>");
        fs.writeFileSync(path.join(input, "logo.svg"), data);
        fs.writeFileSync(path.join(input, "empty.svg"), "");
        manifest.images = [{ href: "logo.svg" }, { href: "empty.svg" }];
        expect(pack(archive).status).toBe(0);
        const profile = await customizationPackageProvisioning(fileName);
        if ("error" in profile) throw new Error(profile.message);

        const baseUrl = profileBaseUrl(profile.id, profile.revision);
        const logoUrl = profileAssetUrl(baseUrl, "./logo.svg");
        const open = jest.spyOn(jest.requireActual<typeof import("yauzl")>("yauzl"), "openPromise");
        try {
            const head = await profileAssetResponse([profile], logoUrl, {}, true, "bytes=0-4");
            expect(head).toMatchObject({
                statusCode: 200,
                headers: {
                    "Content-Length": String(data.length), "Content-Type": "image/svg+xml",
                    "Accept-Ranges": "bytes", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                },
            });
            expect(head.data).toBeUndefined();
            expect(head.headers).not.toHaveProperty("Content-Range");
            await expect(profileAssetResponse([profile], profileAssetUrl(baseUrl, "empty.svg"), {}, true)).resolves.toMatchObject({
                statusCode: 200, headers: { "Content-Length": "0" },
            });
            await expect(profileAssetResponse([profile], profileAssetUrl(baseUrl, "missing.svg"), {}, true)).resolves.toMatchObject({ statusCode: 404 });
            await expect(profileAssetResponse([{ ...profile }], logoUrl, {}, true)).resolves.toMatchObject({ statusCode: 404 });
            expect(open).not.toHaveBeenCalled();

            const get = await profileAssetResponse([profile], logoUrl, {}, false, "bytes=0-4");
            expect(open).toHaveBeenCalledTimes(1);
            expect(get).toMatchObject({
                statusCode: 206, headers: { "Content-Length": "5", "Content-Range": `bytes 0-4/${data.length}` },
            });
            expect(await buffer(get.data as NodeJS.ReadableStream)).toEqual(data.subarray(0, 5));
        } finally {
            open.mockRestore();
        }

        const entries = await readEntries(archive);
        entries.set("logo.svg", Buffer.from("<svg>cafè</svg>"));
        await writeEntries(archive, entries);
        await expect(profileAssetResponse([profile], logoUrl, {}, false, "bytes=0-4")).resolves.toMatchObject({ statusCode: 404 });
    });

    it("pins presentation and OPDS links to content across re-signing and same-timestamp replacement", async () => {
        const { customizationPackageProvisioning, customizationWellKnownFolder } = loadProvisioning();
        const { profileAssetResponse } = jest.requireActual<typeof import("readium-desktop/main/streamer/profileAssetResponse")>(
            "readium-desktop/main/streamer/profileAssetResponse",
        );
        const fileName = "presentation.thorium";
        const archive = path.join(customizationWellKnownFolder, fileName);
        const cover = "café logo.svg";
        const external = "https://example.org/book.epub";
        fs.writeFileSync(path.join(input, cover), "icon");
        fs.writeFileSync(path.join(input, "book.epub"), "first");
        Object.assign(manifest, { privateExtension: "omitted" });
        fs.writeFileSync(path.join(input, "wide.svg"), "wide logo");
        manifest.images = [
            { rel: "logo", href: cover, title: { en: "Our logo" }, width: 75, height: 75 },
            { rel: "logo", href: "wide.svg", type: "image/svg+xml", width: 240, height: 60 },
        ];
        manifest.links = [{ rel: "catalog", href: "https://example.org/", properties: {
            authenticate: { href: "https://example.org/auth", type: "application/opds-authentication+json" },
        } }];
        const acquisition = { type: "application/epub+zip", rel: "http://opds-spec.org/acquisition" };
        const data = "data:image/png;base64,QQ==";
        manifest.publications = [{
            metadata: { identifier: "urn:book", title: "My book" },
            links: [{ ...acquisition, href: "book.epub" }, { ...acquisition, href: external }],
            images: [
                { href: cover, type: "image/svg+xml", rel: "http://opds-spec.org/image" },
                { href: "//example.org/thumbnail.png", type: "image/png" }, { href: data, type: "image/png" },
            ],
        }];
        const signAndLoad = async () => {
            expect(pack().status).toBe(0);
            fs.renameSync(output, archive);
            const result = await customizationPackageProvisioning(fileName);
            if ("error" in result) throw new Error(result.message);
            return result;
        };
        const first = await signAndLoad();
        const baseUrl = profileBaseUrl(first.id, first.revision);
        const logoUrl = profileAssetUrl(baseUrl, cover);
        expect(first.logoUrl).toBe(logoUrl);
        expect(parseProfileAssetUrl(logoUrl + "?v=1#icon")).toEqual({ id: first.id, entry: cover, revision: first.revision });
        const [view] = first.opdsPublicationView;
        const digest = createHash("sha256").update("first").digest("hex");
        expect(view).toMatchObject({
            profileSource: { id: first.id, revision: first.revision },
            documentTitle: "My book",
            openAccessLinks: [{ url: profileAssetUrl(baseUrl, "book.epub"), profileAssetDigest: digest }, { url: external }],
            cover: {
                coverLinks: [{ url: logoUrl }],
                thumbnailLinks: [{ url: logoUrl }, { url: "https://example.org/thumbnail.png" }, { url: data }],
            },
        });
        expect(first.presentation).toMatchObject({ theme: manifest.theme, images: manifest.images, links: manifest.links });
        expect(JSON.parse(JSON.stringify(first.presentation))).toStrictEqual(first.presentation);
        for (const key of ["signature", "publications", "contentHash", "contentHashAlgorithm", "privateExtension"]) {
            expect(first.presentation).not.toHaveProperty(key);
        }
        const signedAgain = await signAndLoad();
        expect(signedAgain.revision).toBe(first.revision);
        const imported = buildOpdsPublicationDocumentPatch(view.openAccessLinks[0], view);
        expect(imported.opdsPublication.profileAssetDigest).toBe(digest);
        jest.mocked(repository.findAll).mockReturnValue([{ ...imported, identifier: "shelf" } as PublicationDocument]);
        manifest.theme.color.dark.primary = "#123456";
        Object.assign(manifest.links[0], { title: { en: { text: "invalid" } } });
        const refreshed = await signAndLoad();
        expect(refreshed.presentation.links[0]).not.toHaveProperty("title");
        const [bundled, remote] = refreshed.opdsPublicationView[0].openAccessLinks;
        expect(bundled.url).not.toBe(view.openAccessLinks[0].url);
        expect(bundled.localBookshelfPublicationId).toBe("shelf");
        expect(remote.localBookshelfPublicationId).toBeUndefined();
        fs.writeFileSync(path.join(input, "book.epub"), "second");
        const changed = await signAndLoad();
        expect(changed.opdsPublicationView[0].openAccessLinks[0].localBookshelfPublicationId).toBeUndefined();
        expect(changed.version).toBe(first.version);
        expect(changed.revision).not.toBe(first.revision);
        expect(changed.logoUrl).not.toBe(first.logoUrl);
        for (const head of [true, false]) {
            await expect(profileAssetResponse([changed], logoUrl, {}, head)).resolves.toMatchObject({ statusCode: 404 });
            await expect(profileAssetResponse([changed], changed.logoUrl + "?v=1#icon", {}, head)).resolves.toMatchObject({ statusCode: 200 });
        }
    });

    it("rejects stale and unsupported imports before extraction and cleans up only its own temporary books", async () => {
        const { customizationPackageProvisioning, customizationWellKnownFolder } = loadProvisioning();
        const fileName = "local-import.thorium";
        const book = Buffer.from("current EPUB bytes");
        fs.writeFileSync(path.join(input, "book.epub"), book);
        manifest.links = [{ href: "book.epub", properties: {} }];
        expect(pack(path.join(customizationWellKnownFolder, fileName)).status).toBe(0);
        const profile = await customizationPackageProvisioning(fileName);
        if ("error" in profile) throw new Error(profile.message);
        const imported = jest.fn((file: string) => {
            expect(fs.readFileSync(file)).toEqual(book);
            return [{ identifier: "new-book" }, false];
        });
        const save = jest.fn((document: PublicationDocument) => document);
        jest.doMock("typed-redux-saga/macro", () => jest.requireActual("typed-redux-saga"));
        jest.doMock("readium-desktop/main/di", () => ({
            diMainGet: () => ({ getState: () => ({ customization: { provision: [profile] } }), save }),
        }));
        jest.doMock("electron", () => ({ app: { getPath: () => directory } }));
        jest.doMock("node-fetch", () => ({}));
        jest.doMock("nanoid", () => ({ nanoid: () => "import" }));
        jest.doMock("readium-desktop/common/services/translator", () => ({ getTranslator: () => ({ translate: (key: string) => key }) }));
        jest.doMock("readium-desktop/main/redux/sagas/downloader", () => ({}));
        jest.doMock("readium-desktop/main/redux/sagas/api/publication/packager/packageLink", () => ({}));
        jest.doMock("readium-desktop/main/redux/sagas/api/publication/import/importFromFs", () => ({ importFromFsService: imported }));
        jest.doMock("readium-desktop/main/redux/sagas/api/publication/import/opdsCover", () => ({ selectOpdsCoverLink: (): undefined => undefined }));
        const { importFromLinkService } = jest.requireActual<typeof import("readium-desktop/main/redux/sagas/api/publication/import/importFromLink")>(
            "readium-desktop/main/redux/sagas/api/publication/import/importFromLink",
        );
        const start = (url: string, type = "application/epub+zip") => runSaga({ onError: () => undefined }, importFromLinkService,
            { url, type, profileAssetDigest: "untrusted" }, false);
        const load = (url: string, type?: string) => start(url, type).toPromise();
        const current = profileAssetUrl(profileBaseUrl(profile.id, profile.revision), "book.epub");
        const stale = profileAssetUrl(profileBaseUrl(profile.id, "0".repeat(64)), "book.epub");
        const legacy = `thoriumhttps://0.0.0.0/custom-profile-zip/${encodeURIComponent(Buffer.from(profile.id).toString("base64"))}/Ym9vay5lcHVi`;
        const before = fs.readdirSync(directory);
        await expect(load(stale)).rejects.toThrow("message.import.errors.profileMissing");
        await expect(load(legacy)).rejects.toThrow("message.import.errors.profileAssetUrl");
        for (const type of ["application/webpub+json", "application/audiobook+json", "application/json", "application/ld+json", "text/html", ""]) {
            await expect(load(current, type)).rejects.toMatchObject({ reason: "unsupportedFormat" });
        }
        expect(fs.readdirSync(directory)).toEqual(before);
        expect(imported).not.toHaveBeenCalled();
        imported.mockImplementationOnce(() => { throw new Error("invalid publication"); });
        await expect(load(current)).rejects.toThrow("invalid publication");
        expect(fs.readdirSync(directory)).toEqual(before);
        await load(current);
        expect(save.mock.calls[0][0].opdsPublication).toMatchObject({
            url: current, profileAssetDigest: createHash("sha256").update(book).digest("hex"),
        });
        expect(fs.readdirSync(directory)).toEqual(before);
        const collision = path.join(directory, "import.epub");
        // A cancelled saga can finish before its asynchronous cleanup. Wait for the actual unlink.
        const unlink = fs.promises.unlink;
        let notifyRemoved: (file: fs.PathLike) => void;
        const removed = new Promise<fs.PathLike>((resolve) => { notifyRemoved = resolve; });
        const cleanup = jest.spyOn(fs.promises, "unlink").mockImplementationOnce(async (file) => {
            await unlink(file);
            notifyRemoved(file);
        });
        try {
            start(current).cancel();
            await expect(removed).resolves.toBe(collision);
            expect(fs.readdirSync(directory)).toEqual(before);
        } finally {
            cleanup.mockRestore();
        }
        fs.writeFileSync(collision, "other file");
        await expect(load(current)).rejects.toThrow("message.import.errors.profileEntryMissing");
        expect(fs.readFileSync(collision, "utf8")).toBe("other file");
        expect(imported).toHaveBeenCalledTimes(2);
    });

    it("keeps Thorium asset reads and publication imports bound to the provisioned archive", async () => {
        const { customizationPackageProvisioning, customizationWellKnownFolder, readProfileAsset } = loadProvisioning();
        const fileName = "signed.thorium";
        const archive = path.join(customizationWellKnownFolder, fileName);
        const prefix = Buffer.alloc(128 * 1024 + 17, "profile");
        const data = Buffer.concat([prefix, Buffer.from("plumless")]);
        const replacement = Buffer.concat([prefix, Buffer.from("buckeroo")]);
        expect(crc32(data)).toBe(crc32(replacement));
        fs.writeFileSync(path.join(input, "book.epub"), data);
        manifest.links = [{ href: "./book.epub", properties: {} }];
        manifest.description = "original";
        expect(pack(archive).status).toBe(0);
        const profile = await customizationPackageProvisioning(fileName);
        if ("error" in profile) throw new Error(profile.message);
        const entries = await readEntries(archive);
        const originalManifest = entries.get("manifest.json");
        await expect(readProfileAsset(profile, "manifest.json")).resolves.toEqual(originalManifest);
        const asset = await readProfileAsset(profile, "./book.epub");
        expect(asset.equals(data)).toBe(true);
        const destination = path.join(directory, "import.epub");
        await readProfileAsset(profile, "book.epub", destination);
        expect(fs.readFileSync(destination).equals(data)).toBe(true);

        entries.set("book.epub", replacement);
        await writeEntries(archive, entries);
        await expect(customizationPackageProvisioning(fileName)).resolves.toMatchObject({
            error: true, message: expect.stringContaining("contentHash does not match"),
        });
        await expect(readProfileAsset(profile, "book.epub")).rejects.toThrow("changed since verification");
        const failedDestination = path.join(directory, "failed.epub");
        await expect(readProfileAsset(profile, "book.epub", failedDestination)).rejects.toThrow("changed since verification");
        expect(fs.existsSync(failedDestination)).toBe(false);

        entries.set("book.epub", data);
        entries.set("manifest.json", Buffer.from(originalManifest.toString("utf8").replace("original", "tampered")));
        await writeEntries(archive, entries);
        await expect(customizationPackageProvisioning(fileName)).resolves.toMatchObject({
            error: true, message: expect.stringContaining("Invalid manifest signature"),
        });
        await expect(readProfileAsset(profile, "manifest.json")).rejects.toThrow("changed since verification");
    });

    it("rejects mismatched keys without producing an archive", () => {
        fs.writeFileSync(path.join(input, "manifest.json"), JSON.stringify(manifest));
        const result = run(
            "pack",
            "--input",
            input,
            "--output",
            output,
            "--private-key",
            privateKeyFile,
            "--public-key",
            otherPublicKeyFile,
        );
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("keys do not match");
        expect(fs.existsSync(output)).toBe(false);
    });

    it("reports missing profile and publication resources before writing output", () => {
        manifest.images = [{ href: "./images/logo.svg" }];
        manifest.links = [{ href: "./screens/help.html", properties: {} }];
        manifest.publications = [{ images: [{ href: "books/cover.png" }], links: [{ href: "./books/book.epub" }] }];
        const result = pack();
        expect(result.status).toBe(1);
        for (const file of ["images/logo.svg", "screens/help.html", "books/cover.png", "books/book.epub"]) {
            expect(result.stderr).toContain(file);
        }
        expect(fs.existsSync(output)).toBe(false);
    });

    it.each(["../outside.svg", "./../outside.svg", "/absolute.svg", "images\\logo.svg", "C:/outside.svg"])(
        "rejects a nonportable or escaping resource path: %s",
        (href) => {
            manifest.images = [{ href }];
            const result = pack();
            expect(result.status).toBe(1);
            expect(result.stderr).toContain("Invalid local resource path");
            expect(fs.existsSync(output)).toBe(false);
        },
    );

    it("preserves an existing destination and reports output errors with exit code 1", () => {
        fs.writeFileSync(output, "existing profile");
        const existing = pack();
        expect(existing.status).toBe(1);
        expect(existing.stdout).not.toContain("OUTPUT=");
        expect(fs.readFileSync(output, "utf8")).toBe("existing profile");
        expect(pack(path.join(directory, "missing", "profile.thorium")).status).toBe(1);
        expect(fs.readdirSync(directory).filter((name) => name.startsWith(".thorium-profile-"))).toEqual([]);
    });

    it.each([
        ["modified", "2026-10-05T7:37:37Z"],
        ["created", "2026-02-29T07:37:37Z"],
        ["modified", "2026-10-05T07:37:37"],
        ["created", "2026-10-05T07:37:37+01"],
        ["modified", "2026-10-05T23:59:60Z"],
    ] as const)("rejects an invalid %s timestamp before signing: %s", (field, timestamp) => {
        manifest[field] = timestamp;
        const result = pack();
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("data/" + field);
        expect(fs.existsSync(output)).toBe(false);
    });

    it("accepts fractional seconds and explicit offsets with optional modified", () => {
        manifest.created = "2024-02-29T08:37:37.123+01:00";
        delete manifest.modified;
        expect(pack().status).toBe(0);
        expect(run("verify", "--input", output, "--public-key", publicKeyFile).status).toBe(0);
    });

    it("rejects unsupported manifest versions and invalid manifest JSON", () => {
        manifest.version = 2;
        const result = pack();
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("Unsupported manifest version");
        fs.writeFileSync(path.join(input, "manifest.json"), "{");
        expect(
            run(
                "pack",
                "--input",
                input,
                "--output",
                output,
                "--private-key",
                privateKeyFile,
                "--public-key",
                publicKeyFile,
            ).status,
        ).toBe(1);
        expect(fs.existsSync(output)).toBe(false);
    });

    it.each([
        ["pack", "--signed=tru"],
        ["pack", "--input", ".", "--output", "profile.thorium"],
        ["verify", "--input", "profile.thorium"],
        ["unknown", "--input", ".", "--public-key", "key.pem"],
    ])("rejects invalid or incomplete arguments: %j", (...args) => {
        expect(run(...args).status).toBe(1);
    });

    it("verifies against the supplied trusted public key", () => {
        expect(pack().status).toBe(0);
        const result = run("verify", "--input", output, "--public-key", otherPublicKeyFile);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("does not match the supplied public key");
    });

    it("rejects altered manifests, same-CRC resource substitutions and corrupt ZIP data", async () => {
        const originalData = Buffer.from("plumless");
        const replacement = Buffer.from("buckeroo");
        expect(crc32(originalData)).toBe(crc32(replacement));
        fs.writeFileSync(path.join(input, "logo.svg"), originalData);
        manifest.images = [{ href: "./logo.svg" }];
        expect(pack().status).toBe(0);
        const original = await readEntries(output);
        const changedManifest = new Map(original);
        const signed = JSON.parse(original.get("manifest.json").toString("utf8")) as ICustomizationManifest;
        signed.description = "tampered description";
        changedManifest.set("manifest.json", Buffer.from(JSON.stringify(signed)));
        const tampered = path.join(directory, "tampered.thorium");
        await writeEntries(tampered, changedManifest);
        expect(run("verify", "--input", tampered, "--public-key", publicKeyFile).stderr).toContain(
            "Invalid manifest signature",
        );

        const changedResource = new Map(original);
        changedResource.set("logo.svg", replacement);
        await writeEntries(tampered, changedResource);
        const result = run("verify", "--input", tampered, "--public-key", publicKeyFile);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("contentHash does not match");

        const damaged = fs.readFileSync(tampered);
        const index = damaged.indexOf(replacement);
        expect(index).toBeGreaterThan(0);
        damaged[index] ^= 1;
        fs.writeFileSync(tampered, damaged);
        const corrupt = run("verify", "--input", tampered, "--public-key", publicKeyFile);
        expect(corrupt.status).toBe(1);
        expect(corrupt.stderr).toContain("CRC32 mismatch");
    });

    it.each(["contentHashAlgorithm", "data/modified"])("rejects legacy signed profiles for invalid %s", async (reason) => {
        expect(pack(output, "--legacy").status).toBe(0);
        if (reason === "data/modified") {
            // v3.5.1 allowed single-digit hours. Re-sign because pack requires a current input timestamp.
            const entries = await readEntries(output);
            const { signature, ...payload } = JSON.parse(entries.get("manifest.json").toString("utf8"));
            payload.modified = "2025-12-02T7:37:37Z";
            signature.value = sign("sha256", Buffer.from(JSON.stringify(payload)), fs.readFileSync(privateKeyFile)).toString("hex");
            entries.set("manifest.json", Buffer.from(JSON.stringify({ ...payload, signature })));
            await writeEntries(output, entries);
        }
        const result = run("verify", "--input", output, "--public-key", publicKeyFile);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain(reason);
    });
});
