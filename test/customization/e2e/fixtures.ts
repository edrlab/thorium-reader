import { _electron, expect, test as base, type ElectronApplication, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { closeTestApp, collectCoverage } from "../../e2e/coverage";
import type {
    ICustomizationLink, ICustomizationManifest, ICustomizationManifestLinkPropertiesExtension,
} from "readium-desktop/common/readium/customization/manifest";

const root = path.resolve(__dirname, "../../..");
const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
export const versionQuery = "?thoriumdesktop=" + encodeURIComponent(version);
const devKeys = path.join(root, "resources/customization-profile-keys/dev");
const sample = path.join(root, "test/customization/profile");
const { theme }: ICustomizationManifest = JSON.parse(fs.readFileSync(path.join(sample, "troublion/manifest.json"), "utf8"));

interface Edition {
    primary?: string;
    self?: string | false;
    identifier?: string;
    description?: string;
    links?: (ICustomizationLink & { properties?: ICustomizationManifestLinkPropertiesExtension })[];
    images?: ICustomizationLink[];
    publications?: ICustomizationManifest["publications"];
    files?: Record<string, string | Buffer>;
}

class Publisher {
    readonly requests: IncomingMessage[] = [];
    readonly unexpected: string[] = [];
    readonly data = fs.mkdtempSync(path.join(tmpdir(), "thorium-e2e-"));
    readonly folder = path.join(this.data, "custom-profiles");
    readonly installed = path.join(this.folder, "installed.thorium");
    readonly server = createServer((req, res) => {
        this.requests.push(req);
        this.respond(req, res);
    });
    origin: string;
    app: ElectronApplication;
    page: Page;
    private unexpectedRequest = (req: IncomingMessage, res: ServerResponse) => {
        this.unexpected.push(`${req.method} ${req.url}`);
        res.writeHead(404).end();
    };
    respond = this.unexpectedRequest;

    constructor(readonly title: string, private readonly output: string) {
        fs.mkdirSync(this.folder);
    }

    pack(version: number, edition: Edition = {}, keys = devKeys) {
        const source = fs.mkdtempSync(path.join(this.output, `v${version}-`));
        const archive = source + ".thorium";
        const slug = this.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
        const manifest = {
            version: 1,
            identifier: edition.identifier ?? `thorium-manifest://e2e.${slug}`,
            title: this.title,
            description: edition.description ?? `Edition ${version}`,
            created: "2025-01-01T00:00:00Z",
            modified: new Date(Date.UTC(2026, 0, version)).toISOString(),
            theme: edition.primary ? {
                color: {
                    light: { ...theme.color.light, primary: edition.primary },
                    dark: { ...theme.color.dark, primary: edition.primary },
                },
            } : theme,
            images: edition.images ?? [],
            links: [
                ...(edition.self === false ? [] : [{ rel: "self", href: edition.self ?? this.origin + "/profile" }]),
                ...(edition.links ?? []),
            ],
            publications: edition.publications,
        };
        fs.writeFileSync(path.join(source, "manifest.json"), JSON.stringify(manifest, undefined, 2));
        for (const [file, contents] of Object.entries(edition.files ?? {})) {
            fs.writeFileSync(path.join(source, file), contents);
        }
        execFileSync(process.execPath, [
            path.join(root, "scripts/thorium-profile.cjs"), "pack", "--input", source, "--output", archive,
            "--private-key", path.join(keys, "private.pem"), "--public-key", path.join(keys, "public.pem"),
        ]);
        return fs.readFileSync(archive);
    }

    async launch(...files: string[]) {
        if (!fs.existsSync(path.join(root, "dist/main.js"))) throw new Error("Run npm run build before the Electron suite");
        this.app = await _electron.launch({
            cwd: root,
            args: [path.join(__dirname, "electron.cjs"), "--user-data-dir=" + this.data, "--lang=en-US", ...files],
        });
        this.page = await this.window("library");
        await expect(this.page.getByRole("button", { name: "Application Settings" })).toBeVisible();
    }

    async close() {
        if (!this.app) return;
        const app = this.app;
        this.app = undefined;
        try {
            if (!this.page?.isClosed()) await collectCoverage(app);
        } finally {
            await closeTestApp(app, this.data);
        }
    }

    async window(kind: "library" | "reader") {
        const suffix = `/index_${kind}.html`;
        let page: Page;
        await expect.poll(() => {
            page = this.app.windows().find((win) => win.url().split(/[?#]/, 1)[0].endsWith(suffix));
            return !!page;
        }, { message: `Waiting for Thorium's ${kind} window`, timeout: 25_000 }).toBe(true);
        return page;
    }

    holdDownload() {
        return new Promise<ServerResponse>((resolve) => {
            this.respond = (request, response) => {
                if (request.method !== "GET" || request.url !== "/profile" + versionQuery) return this.unexpectedRequest(request, response);
                this.respond = this.unexpectedRequest;
                resolve(response);
            };
        });
    }

    async closeSettings() {
        const dialog = this.page.getByRole("dialog", { name: "Settings", exact: true });
        await dialog.getByRole("button", { name: "Close", exact: true }).click();
        await expect(dialog).toBeHidden();
    }

    async settings() {
        await this.page.getByRole("button", { name: "Application Settings" }).click();
        await this.page.getByRole("tab", { name: "Profiles" }).click();
        await expect(this.radio).toBeVisible();
    }

    async start(archive: Buffer) {
        fs.writeFileSync(this.installed, archive);
        await this.launch();
        await this.settings();
    }

    get radio() { return this.page.getByRole("radio", { name: this.title, exact: true }); }
    get status() { return this.page.getByRole("status", { name: this.title, exact: true }); }
    get check() { return this.page.getByRole("button", { name: "Check for updates " + this.title, exact: true }); }

    async activate() {
        await this.page.getByRole("radiogroup").getByRole("heading", { name: this.title }).click();
        await expect(this.radio).toBeChecked();
        await expect(this.page.getByRole("alertdialog")).toBeVisible();
    }

    async dismissWelcome() {
        const dialog = this.page.getByRole("alertdialog");
        await dialog.getByRole("button", { name: "Yes" }).click();
        await expect(dialog).toBeHidden();
    }

    async assertInstalled(expected: Buffer, name = "installed.thorium") {
        await expect(() => {
            expect(fs.readdirSync(this.folder)).toEqual([name]);
            expect(fs.readFileSync(path.join(this.folder, name)).equals(expected), "Installed archive contents").toBe(true);
        }).toPass({ timeout: 12_000 });
    }
}

export const test = base.extend<{ profile: Publisher }>({
    profile: async ({}, run, info) => {
        const profile = new Publisher(info.title, info.outputPath());
        try {
            profile.server.listen(0, "127.0.0.1");
            await once(profile.server, "listening");
            const address = profile.server.address();
            if (!address || typeof address === "string") throw new Error("Missing publisher port");
            profile.origin = `http://127.0.0.1:${address.port}`;
            await run(profile);
            if (info.status !== info.expectedStatus && profile.page && !profile.page.isClosed()) {
                const image = await profile.page.screenshot({ timeout: 3000 });
                await info.attach("library", { body: image, contentType: "image/png" });
            }
        } finally {
            try {
                await profile.close();
                if (process.env.THORIUM_E2E_COVERAGE === "1") {
                    for (const file of fs.readdirSync(profile.data)) {
                        if (/^e2e-coverage-\d+-\d+\.json$/.test(file)) {
                            fs.copyFileSync(path.join(profile.data, file), info.outputPath(file));
                        }
                    }
                }
            } finally {
                profile.server.close();
                profile.server.closeAllConnections();
                fs.rmSync(profile.data, { recursive: true, force: true, maxRetries: 5 });
            }
            expect(profile.unexpected, "Unexpected publisher requests").toEqual([]);
        }
    },
});
