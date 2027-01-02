const fs = require("node:fs");
const path = require("node:path");
const { createCoverageMap } = require("istanbul-lib-coverage");
const { coverageFiles } = require("./coverage-source.cjs");

const root = path.resolve(__dirname, "..");
const summary = path.join(root, "coverage", "frontend-lines.json");
fs.rmSync(summary, { force: true });
const journeys = createCoverageMap(coverageFiles("e2e").read());
const renderer = createCoverageMap(coverageFiles("renderer-jest").read());
const files = {};
const total = { lines: 0, e2e: 0, jestOnly: 0, covered: 0 };

// Webpack and ts-jest emit different helpers. Use the same mapped source lines
// as the E2E metric and never merge their incompatible statement or branch IDs.
for (const file of journeys.files()) {
    const lines = journeys.fileCoverageFor(file).getLineCoverage();
    const tests = renderer.data[file]?.getLineCoverage();
    const name = path.relative(root, file).replaceAll("\\", "/");
    const result = { lines: Object.keys(lines).length, e2e: 0, jestOnly: 0, covered: 0, missing: [] };
    for (const [line, hits] of Object.entries(lines)) {
        if (hits) result.e2e++;
        else if (tests?.[line]) result.jestOnly++;
        else result.missing.push(Number(line));
    }
    result.covered = result.e2e + result.jestOnly;
    for (const key of Object.keys(total)) total[key] += result[key];
    files[name] = result;
}

if (!total.lines || !total.e2e || !journeys.files().some(file => renderer.data[file]?.toSummary().lines.covered)) {
    throw new Error("Missing renderer coverage. Run the E2E and renderer suites in the same checkout.");
}
fs.writeFileSync(summary, JSON.stringify({ total, files }, undefined, 2) + "\n");
const describe = count => `${(Math.floor(10_000 * count / total.lines) / 100).toFixed(2)}% (${count}/${total.lines})`;
console.log(`Electron journeys cover ${describe(total.e2e)} of renderer lines.`);
console.log(`Jest covers ${total.jestOnly} additional lines. Combined frontend coverage is ${describe(total.covered)}.`);
const remaining = Math.ceil(0.9 * total.lines) - total.covered;
if (remaining > 0) {
    console.log(`Another ${remaining} renderer lines are needed to reach 90% combined coverage.`);
    if (process.argv.includes("--check")) process.exitCode = 1;
}
