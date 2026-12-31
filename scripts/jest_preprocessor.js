const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const tsJest = require("ts-jest");
const tsJestTransformer = tsJest.default.createTransformer({
    babelConfig: false,
    tsconfig: path.join(__dirname, "../tsconfig.jest.json"),
});

const webpackConfig = require("../webpack.config-preprocessor-directives");
const preProcessorKeys = Object.keys(webpackConfig.definePlugin.definitions);
const preprocessorCacheKey = createHash("sha256")
    .update(readFileSync(__filename))
    .update(JSON.stringify(webpackConfig.definePlugin.definitions))
    .digest("hex");

module.exports = {
    getCacheKey(src, filename, options) {
        return tsJestTransformer.getCacheKey(src, filename, options) + preprocessorCacheKey;
    },
    process: function (src, filename, ...rest) {
        src = tsJestTransformer.process(src, filename, ...rest).code;

        let needsPatching = false;
        for (const key of preProcessorKeys) {
            needsPatching = src.indexOf(key) >= 0;
            if (needsPatching) {
                // console.log(`================ JEST TRANSFORM PROCESS: ${filename}`);
                break;
            }
        }
        // if (needsPatching) {
        //     console.log("--- BEFORE: ---");
        //     console.log("--- BEFORE: ---");
        //     console.log("--- BEFORE: ---");
        //     console.log("--- BEFORE: ---");
        //     console.log(src);
        //     console.log("--- /BEFORE ---");
        //     console.log("--- /BEFORE ---");
        //     console.log("--- /BEFORE ---");
        //     console.log("--- /BEFORE ---");
        // }

        preProcessorKeys.forEach((key) => {
            const value = webpackConfig.definePlugin.definitions[key];

            if (src.indexOf(key) >= 0) {
                // console.log("------>");
                // console.log("------>");
                // console.log("------>");
                // console.log("------>");
                // console.log("------>");
                // console.log("------>");
                // console.log(`------> : ${key} => ${value}`);
                // console.log("------>");
                // console.log("------>");
                // console.log("------>");
                // console.log("------>");
                // console.log("------>");
                // console.log("------>");

                const regexp = new RegExp(`${key}`, "g");
                // console.log(regexp);

                src = src.replace(regexp, value);

                if (src.indexOf(key) >= 0) {
                    console.log("???????????");
                    console.log("???????????");
                    console.log("???????????");
                    console.log("???????????");
                    console.log("???????????");
                    console.log("???????????");
                    console.log("???????????");
                    console.log("???????????");
                    console.log(`------> : ${key} => ${value}`);
                    console.log(regexp);
                }
            }
        });

        // if (needsPatching) {
        //     console.log("--- AFTER: ---");
        //     console.log("--- AFTER: ---");
        //     console.log("--- AFTER: ---");
        //     console.log("--- AFTER: ---");
        //     console.log(src);
        //     console.log("--- /AFTER ---");
        //     console.log("--- /AFTER ---");
        //     console.log("--- /AFTER ---");
        //     console.log("--- /AFTER ---");
        // }

        return {code: src};
    }
};
