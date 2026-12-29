// Run from the repository root with node --test test/main/streamer/e2e/publicationCache.e2e.cjs
const { _electron } = require("@playwright/test");
const CopyPlugin = require("copy-webpack-plugin");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const webpack = require("webpack");

test("removing a publication during a cold asset request never reads a closed ZIP", { timeout: 90000 }, async (t) => {
    process.env.SKIP_CHECK_TYPESCRIPT = "1";
    const config = require("../../../../webpack.config.main.js");
    await fs.mkdir(config.output.path, { recursive: true });
    const output = await fs.mkdtemp(path.join(config.output.path, "streamer-e2e-"));
    t.after(() => fs.rm(output, { recursive: true, force: true, maxRetries: 3 }));
    await new Promise((resolve, reject) => webpack({
        ...config,
        entry: path.join(__dirname, "electron.cjs"),
        output: { ...config.output, path: output, filename: "electron.cjs" },
        plugins: config.plugins.filter(plugin => !(plugin instanceof CopyPlugin)),
        resolve: {
            ...config.resolve,
            alias: {
                "@r2-shared-js/parser/publication-parser$": path.join(__dirname, "observeParse.cjs"),
                ...config.resolve.alias,
            },
        },
    }, (err, stats) => {
        if (err) reject(err);
        else if (stats.hasErrors()) reject(new Error(stats.toString("errors-only")));
        else resolve();
    }));

    const file = path.resolve("projects/opds-progression/fixtures/accessible_epub_3.epub");
    const electron = await _electron.launch({
        args: [path.join(output, "electron.cjs"), "--user-data-dir=" + path.join(output, "profile"), "--epub=" + file],
    });
    try {
        const page = await electron.firstWindow();
        await page.locator("#preface_h").waitFor({ timeout: 10000 });
        await page.waitForLoadState("load");
        const fetchAsset = () => page.evaluate(async () => {
            const response = await fetch("css/epub.css", { cache: "no-store" });
            return { status: response.status, text: await response.text() };
        });
        await electron.evaluate(({ app }) => app.emit("close-after-cache-hit"));
        const first = await fetchAsset();
        assert.equal(await electron.evaluate(({ app }) => app.sharedPublicationRemoved), true);
        const retry = await fetchAsset();
        const version = await electron.evaluate(() => process.versions.electron);
        t.diagnostic(`Electron ${version} returned ${first.status} on the first fetch and ${retry.status} on retry`);
        assert.equal(retry.status, 200);
        assert.match(retry.text, /@charset/);
        if (first.status === 200) {
            assert.equal(first.text, retry.text);
        } else {
            assert.match(first.text, /Publication load invalidated/);
        }
    } finally {
        await electron.close();
    }
});
