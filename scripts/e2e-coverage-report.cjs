const fs = require("node:fs");
const path = require("node:path");
const { createCoverageMap } = require("istanbul-lib-coverage");
const { createInstrumenter } = require("istanbul-lib-instrument");
const { createContext } = require("istanbul-lib-report");
const { createSourceMapStore } = require("istanbul-lib-source-maps");
const reports = require("istanbul-reports");
const ts = require("typescript");
const { coverageFiles, rendererFiles } = require("./coverage-source.cjs");

const root = path.resolve(__dirname, "..");
const results = ["frontend-e2e", "accessibility-e2e", "profile-e2e"];
const src = path.join(root, "src", "renderer");
const compilerOptions = ts.getParsedCommandLineOfConfigFile(path.join(root, "tsconfig_renderer.json"), {}, ts.sys).options;

// Count unreferenced renderer files at zero even when Webpack never compiled them.
function unbundled(file) {
    const fileName = path.join(root, file);
    const { outputText, sourceMapText } = ts.transpileModule(fs.readFileSync(fileName, "utf8"), {
        compilerOptions, fileName,
    });
    const instrumenter = createInstrumenter({ esModules: true });
    instrumenter.instrumentSync(outputText, file, { ...JSON.parse(sourceMapText), sources: [fileName] });
    return instrumenter.lastFileCoverage();
}

async function collect() {
    const map = createCoverageMap({});
    for (const relative of rendererFiles(src)) {
        const file = "src/renderer/" + relative.replaceAll("\\", "/");
        const metadata = path.join(root, "dist", "e2e-coverage", file + ".json");
        map.addFileCoverage(fs.existsSync(metadata) ? JSON.parse(fs.readFileSync(metadata, "utf8")) : unbundled(file));
    }

    for (const project of results) {
        const directory = path.join(root, "dist", project);
        let snapshots = 0;
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const folder = path.join(directory, entry.name, project === "profile-e2e" ? "" : "profile");
            if (!fs.existsSync(folder)) continue;
            for (const name of fs.readdirSync(folder)) {
                if (!/^e2e-coverage-\d+-\d+\.json$/.test(name)) continue;
                const counters = JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
                for (const [file, { s, f, b }] of Object.entries(counters)) {
                    const coverage = map.fileCoverageFor(file);
                    if (Object.keys(s).length !== Object.keys(coverage.s).length ||
                        Object.keys(f).length !== Object.keys(coverage.f).length ||
                        Object.keys(b).length !== Object.keys(coverage.b).length) {
                        throw new Error(`Stale counters for ${file} in ${entry.name}. Rebuild and rerun the suite.`);
                    }
                    map.addFileCoverage({ ...coverage.data, s, f, b });
                }
                snapshots++;
            }
        }
        if (!snapshots) throw new Error(`Missing coverage snapshots for ${project}`);
    }

    const coverageMap = await createSourceMapStore().transformCoverage(map);
    // Fail on a broken build or missing renderer data instead of publishing a misleading baseline.
    for (const entry of [
        "library/index_library.ts", "library/components/App.tsx",
        "reader/index_reader.ts", "reader/components/App.tsx",
        "reader/pdf/webview/index_pdf.ts",
    ]) {
        if (!coverageMap.fileCoverageFor(path.join(src, entry)).toSummary().lines.covered) {
            throw new Error(`Missing E2E coverage for ${entry}`);
        }
    }
    return coverageMap;
}

async function report() {
    const files = coverageFiles("e2e");
    const collecting = process.argv.includes("--collect");
    if (collecting) files.checkPending();
    const coverageMap = collecting ? await collect() : createCoverageMap(files.read());
    const context = createContext({ dir: path.join(root, "coverage", "e2e"), coverageMap });
    if (collecting) {
        for (const format of ["html", "json", "json-summary"]) {
            reports.create(format).execute(context);
        }
        files.finish();
    }
    reports.create("text-summary").execute(context);
    const { covered, total } = coverageMap.getCoverageSummary().lines;
    const remaining = Math.ceil(0.9 * total) - covered;
    if (remaining > 0) {
        console.log(`Another ${remaining} renderer lines are needed to reach 90% E2E line coverage.`);
        if (process.argv.includes("--check")) process.exitCode = 1;
    }
}

report().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
