const { PublicationParsePromise } = require("../../../../src/r2-xxx-js/r2-shared-js/parser/publication-parser");

// Return the original promise. The observer runs just after the cache's parse handler.
exports.PublicationParsePromise = (file) => {
    const parsing = PublicationParsePromise(file);
    if (exports.onParsed) {
        const notify = exports.onParsed;
        exports.onParsed = undefined;
        parsing.then(() => queueMicrotask(() => notify(file)), () => {});
    }
    return parsing;
};
