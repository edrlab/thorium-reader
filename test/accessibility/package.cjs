// Assemble a test-only ASAR in a private copy of Electron. Release installers are never modified.
const { createPackageWithOptions } = require("@electron/asar");
const { spawnSync } = require("node:child_process");
const { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { basename, dirname, join, relative, resolve } = require("node:path");
const manifest = require("../../package.json");
const locked = require("../../package-lock.json").packages["node_modules/electron"].version;

async function run(folder) {
    const binary = process.env.THORIUM_TEST_ELECTRON || require("electron");
    const mac = process.platform === "darwin";
    const source = mac ? resolve(dirname(binary), "../../..") : dirname(binary);
    const version = (await readFile(join(source, "version"), "utf8")).trim();
    if (version !== locked) throw new Error("Expected Electron " + locked + ", found " + version);
    const app = join(folder, "app");
    const runtime = join(folder, "runtime");
    const resources = mac ? join(runtime, "Electron.app/Contents/Resources") : join(runtime, "resources");
    await mkdir(app);
    await cp(source, runtime, { recursive: true, verbatimSymlinks: true });
    const runner = join(runtime, relative(source, binary));
    const executable = join(dirname(runner), process.platform === "win32" ? "ThoriumTests.exe" : "ThoriumTests");
    // Electron uses the executable name when reporting whether the app is packaged.
    await rename(runner, executable);
    const dist = resolve(__dirname, "../../dist");
    const allowed = manifest.build.files;
    for (const entry of await readdir(dist, { withFileTypes: true })) {
        if (allowed.includes(entry.name + (entry.isDirectory() ? "/" : "")) ||
            (entry.isFile() && /^(?:\d+\..*\.js|[^/]+\.wasm)$/.test(entry.name))) {
            await cp(join(dist, entry.name), join(app, entry.name), { recursive: true });
        }
    }
    const metadata = JSON.parse(await readFile(join(app, "package.json"), "utf8"));
    await writeFile(join(app, "package.json"), JSON.stringify({ ...metadata, main: "test.cjs" }));
    await cp(join(__dirname, "packaged-main.cjs"), join(app, "test.cjs"));
    await createPackageWithOptions(app, join(resources, "app.asar"), { unpack: "*.node" });
    console.log("Testing packaged Thorium " + metadata.version + " with Electron " + version + " on " + process.platform);
    const result = spawnSync(process.execPath, [
        require.resolve("@playwright/test/cli"), "test", "--config=test/accessibility/playwright.config.ts",
        ...process.argv.slice(2),
    ], {
        stdio: "inherit",
        env: { ...process.env, THORIUM_TEST_PACKAGE: executable },
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
}

(async () => {
    const root = resolve(tmpdir());
    const folder = await mkdtemp(join(root, "thorium-a11y-"));
    try {
        await run(folder);
    } finally {
        if (dirname(folder) === root && basename(folder).startsWith("thorium-a11y-")) {
            await rm(folder, { recursive: true, force: true, maxRetries: 4 });
        }
    }
})().catch(err => {
    console.error(err);
    process.exitCode = 1;
});
