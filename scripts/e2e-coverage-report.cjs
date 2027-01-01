const fs = require("node:fs");
const path = require("node:path");
const { createCoverageMap } = require("istanbul-lib-coverage");
const { createInstrumenter } = require("istanbul-lib-instrument");
const { createContext } = require("istanbul-lib-report");
const { createSourceMapStore } = require("istanbul-lib-source-maps");
const reports = require("istanbul-reports");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const results = path.join(root, "dist", "frontend-e2e");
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

async function report() {
    const map = createCoverageMap({});
    for (const relative of fs.readdirSync(src, { recursive: true })) {
        if (!/\.tsx?$/.test(relative) || relative.endsWith(".d.ts")) continue;
        const file = "src/renderer/" + relative.replaceAll("\\", "/");
        const metadata = path.join(root, "dist", "e2e-coverage", file + ".json");
        map.addFileCoverage(fs.existsSync(metadata) ? JSON.parse(fs.readFileSync(metadata, "utf8")) : unbundled(file));
    }

    for (const relative of fs.readdirSync(results, { recursive: true })) {
        if (!/^e2e-coverage-\d+-\d+\.json$/.test(path.basename(relative))) continue;
        const counters = JSON.parse(fs.readFileSync(path.join(results, relative), "utf8"));
        for (const [file, { s, f, b }] of Object.entries(counters)) {
            const coverage = map.fileCoverageFor(file);
            map.addFileCoverage({ ...coverage.data, s, f, b });
        }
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
    const context = createContext({ dir: path.join(root, "coverage", "e2e"), coverageMap });
    for (const format of ["html", "json", "json-summary", "text-summary"]) {
        reports.create(format).execute(context);
    }
}

report().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
