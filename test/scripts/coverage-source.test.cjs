const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { coverageFiles } = require("../../scripts/coverage-source.cjs");

function fixture(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "thorium-coverage-"));
    t.after(() => fs.rmSync(root, { force: true, recursive: true }));
    const source = path.join(root, "src", "renderer", "reader", "Reader.tsx");
    fs.mkdirSync(path.dirname(source), { recursive: true });
    fs.writeFileSync(source, "export const page = 1;");
    return { root, source };
}

test("a same-length source edit invalidates completed and in-progress renderer coverage", t => {
    const { root, source } = fixture(t);
    const e2e = coverageFiles("e2e", root);
    const jest = coverageFiles("renderer-jest", root);
    e2e.start();
    fs.writeFileSync(path.join(root, "coverage", "e2e", "coverage-final.json"), "{}");
    e2e.finish();
    assert.deepEqual(e2e.read(), {});
    jest.start();
    fs.writeFileSync(path.join(root, "coverage", "renderer-jest", "coverage-final.json"), "{}");
    fs.writeFileSync(source, "export const page = 2;");
    assert.throws(() => jest.finish(), /test:renderer:coverage/);
    assert.throws(() => e2e.read(), /test:e2e:coverage/);
});

test("a replacement report or interrupted rerun cannot reuse the previous successful result", t => {
    const { root } = fixture(t);
    const suite = coverageFiles("renderer-jest", root);
    const result = path.join(root, "coverage", "renderer-jest", "coverage-final.json");
    const summary = path.join(root, "coverage", "frontend-lines.json");
    suite.start();
    fs.writeFileSync(result, "{}");
    suite.finish();
    fs.writeFileSync(summary, "{}");
    fs.writeFileSync(result, '{"partial":true}');
    assert.throws(() => suite.read(), /stale/);
    suite.start();
    assert.equal(fs.existsSync(summary), false);
    assert.equal(fs.existsSync(result), false);
    fs.writeFileSync(result, "{}");
    assert.throws(() => suite.read(), /incomplete/);
});

test("failed Playwright runs and snapshots from a different run cannot complete Electron coverage", t => {
    const { root } = fixture(t);
    const scripts = path.join(root, "scripts");
    fs.mkdirSync(scripts);
    for (const script of ["coverage-source.cjs", "e2e-coverage-report.cjs"]) {
        fs.copyFileSync(path.join(__dirname, "../../scripts", script), path.join(scripts, script));
    }
    fs.writeFileSync(path.join(root, "tsconfig_renderer.json"), JSON.stringify({ compilerOptions: { sourceMap: true } }));
    const npm = path.join(root, "stub-npm.cjs");
    const invoke = (script, ...args) => {
        const result = spawnSync(process.execPath, [path.join(scripts, script), ...args], {
            cwd: root, encoding: "utf8",
            env: { ...process.env, npm_execpath: npm, NODE_PATH: path.resolve(__dirname, "../../node_modules") },
        });
        assert.equal(result.status, 1, result.stderr);
        assert.throws(() => coverageFiles("e2e", root).read(), /incomplete/);
        return result.stderr;
    };

    fs.writeFileSync(npm, 'if (process.argv[3] === "test:e2e") throw new Error("Playwright failed");');
    assert.match(invoke("e2e-coverage-report.cjs", "--run"), /Playwright failed/);
    fs.writeFileSync(path.join(root, "coverage", "e2e", "coverage-final.json"), "{}");
    assert.match(invoke("e2e-coverage-report.cjs", "--collect"), /Cannot certify/);
    assert.match(invoke("coverage-source.cjs", "finish", "e2e"), /complete Electron run/);

    fs.writeFileSync(npm, "");
    const profile = path.join(root, "dist", "frontend-e2e", "book", "profile");
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, "e2e-coverage-1-2.json"), JSON.stringify({ runId: "old", counters: {} }));
    assert.match(invoke("e2e-coverage-report.cjs", "--run"), /Coverage from another run/);
});
