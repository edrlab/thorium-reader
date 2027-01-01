const assert = require("node:assert/strict");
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
