const { createInstrumenter } = require("istanbul-lib-instrument");
const path = require("node:path");

// Instrument both ts-loader outputs after Babel macros, before Webpack wraps the modules.
module.exports = function instrumentRenderer(source, inputMap) {
    if (!inputMap || inputMap.sources.length !== 1) {
        throw new Error(`Missing single-source TypeScript map for ${this.resourcePath}`);
    }
    const file = path.relative(this.rootContext, this.resourcePath).replaceAll("\\", "/");
    const instrumenter = createInstrumenter({
        esModules: true,
        coverageGlobalScope: "globalThis",
        coverageGlobalScopeFunc: false,
        produceSourceMap: true,
    });
    const map = { ...inputMap, sourceRoot: "", sources: [this.resourcePath] };
    delete map.sourcesContent;
    const code = instrumenter.instrumentSync(source, file, map);
    // Keep source locations in the build. Only counters cross Electron IPC.
    this.emitFile(`e2e-coverage/${file}.json`, JSON.stringify(instrumenter.lastFileCoverage()));
    this.callback(undefined, code, instrumenter.lastSourceMap());
};
