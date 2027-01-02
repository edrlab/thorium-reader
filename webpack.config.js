const util = require("util");

const mainConfig = require("./webpack.config.main");
const libraryConfig = require("./webpack.config.renderer-library");
const readerConfig = require("./webpack.config.renderer-reader");
const pdfConfig = require("./webpack.config.renderer-pdf");
const pdfExtractConfig = require("./webpack.config.renderer-pdf-extract");
const preloadConfig = require("./webpack.config.preload");

if (process.env.THORIUM_E2E_COVERAGE === "1") {
    const path = require("node:path");
    for (const config of [libraryConfig, readerConfig, pdfConfig, pdfExtractConfig]) {
        config.devtool = "hidden-nosources-source-map";
        config.entry = ["./test/e2e/coverage-renderer.cjs", config.entry];
        config.module.rules.push({
            test: /\.tsx?$/,
            include: path.join(__dirname, "src", "renderer"),
            enforce: "post",
            loader: require.resolve("./scripts/webpack-loader-e2e-coverage.cjs"),
        });
    }
}

// console.log("-------------------- MAIN config:");
// console.log(util.inspect(mainConfig, { colors: true, depth: null, compact: false, customInspect: true }));

// console.log("-------------------- LIBRARY config:");
// console.log(util.inspect(libraryConfig, { colors: true, depth: null, compact: false, customInspect: true }));

// console.log("-------------------- READER config:");
// console.log(util.inspect(readerConfig, { colors: true, depth: null, compact: false, customInspect: true }));

// console.log("-------------------- PDF config:");
// console.log(util.inspect(pdfConfig, { colors: true, depth: null, compact: false, customInspect: true }));

// console.log("-------------------- PRELOAD config:");
// console.log(util.inspect(preloadConfig, { colors: true, depth: null, compact: false, customInspect: true }));

module.exports = [mainConfig, libraryConfig, readerConfig, pdfConfig, pdfExtractConfig, preloadConfig];
