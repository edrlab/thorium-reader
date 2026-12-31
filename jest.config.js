const { pathsToModuleNameMapper } = require("ts-jest");

// const { defaults: tsjPreset } = require('ts-jest/presets');
// const { jsWithTs: tsjPreset } = require('ts-jest/presets');
// const { jsWithBabel: tsjPreset } = require('ts-jest/presets');
// console.log(tsjPreset.transform);

// const { compilerOptions } = require("./tsconfig");
const fs = require("fs");
const jestTsConfig = "<rootDir>/tsconfig.jest.json";
let txt = fs.readFileSync("./tsconfig.json", { encoding: "utf8" }).replace(/\s*\/\/.*/g, "");
txt = txt.replace(/^\s+\/\/.+/gm, "");
// console.log(txt);
const compilerOptions = JSON.parse(txt).compilerOptions;

const jestPathAliases = Object.fromEntries(
    Object.entries(compilerOptions.paths)
        .filter(([key]) => key !== "*"),
);
const pathMaps = pathsToModuleNameMapper(jestPathAliases, { prefix: "<rootDir>/" });
// console.log(pathMaps);
const moduleNameMapper = {
    "^electron$": "<rootDir>/scripts/jest_electron.js",
    "^readium-desktop/main/di$": "<rootDir>/test/main/di.ts", // see src/common/utils.ts convertMultiLangStringToString()
    ...pathMaps,
    // ...{
    //     "^@r2\\-streamer\\-js/(.*)$": "<rootDir>/scripts/jest_void.ts",
    //     "^@r2\\-navigator\\-js/(.*)$": "<rootDir>/scripts/jest_void.ts",
    // },
};
// console.log(moduleNameMapper);

// Files outside these integration groups are unit tests by default.
const integration = [
    "**/test/**/*.integration",
    "**/test/main/{analytics,customization,db,network,storage}/**/*",
    "**/test/**/redux/{middleware,sagas}/**/*",
    "**/test/r2-xxx-js/{chapterSelection,spreadSelection}",
    "**/test/renderer/common/Toast",
    "**/test/renderer/library/{customization/*,opdsBrowseResponse}",
].map((pattern) => pattern + ".test.[jt]s?(x)");
const all = ["**/test/**/*.test.[jt]s?(x)"];
const suites = {
    unit: [...all, ...integration.map((pattern) => "!" + pattern)],
    integration,
};

module.exports = {
    roots: ["<rootDir>/src", "<rootDir>/test"],
    testMatch: suites[process.env.THORIUM_TEST_SUITE] || all,
    collectCoverageFrom: ["src/**/*.{ts,tsx}", "!src/**/*.d.ts", "!src/third_party/**"],
    coverageProvider: "babel",
    coverageReporters: ["text-summary", "html", "lcovonly", "json"],
    verbose: true,
    testEnvironment: "node",
    preset: "ts-jest",
    // globals: {
    // },
    transform: {
        "\\.svg$": "<rootDir>/scripts/jest_svg.js",
        "\\.ts$": "<rootDir>/scripts/jest_preprocessor.js",
        // ...tsjPreset.transform,
        "\\.tsx?$": [
            "ts-jest",
            {
                babelConfig: false,
                tsconfig: jestTsConfig,
            },
        ],
    },
    moduleNameMapper,
    moduleDirectories: ["node_modules", "<rootDir>"],
    moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json"],
    transformIgnorePatterns: [
        "<rootDir>/node_modules/",
        "<rootDir>/dist/",
        "<rootDir>/resources/",
        "<rootDir>/changelogs/",
        "<rootDir>/docs/",
        "<rootDir>/img/",
        "<rootDir>/release/",
        "<rootDir>/scripts/",
    ],
    modulePathIgnorePatterns: [
        "<rootDir>/node_modules/",
        "<rootDir>/dist/",
        "<rootDir>/resources/",
        "<rootDir>/changelogs/",
        "<rootDir>/docs/",
        "<rootDir>/img/",
        "<rootDir>/release/",
        "<rootDir>/scripts/",
    ],
    testPathIgnorePatterns: [
        "<rootDir>/node_modules/",
        "<rootDir>/dist/",
        "<rootDir>/resources/",
        "<rootDir>/changelogs/",
        "<rootDir>/docs/",
        "<rootDir>/img/",
        "<rootDir>/release/",
        "<rootDir>/scripts/",
        "<rootDir>/projects/pdf-annotations/harness/",
        "<rootDir>/src/",
    ],
    setupFilesAfterEnv: ["<rootDir>/scripts/jest_setup.js"],
    // runner: '@jest-runner/electron/main', // package.json dev dep: @jest-runner/electron
};
