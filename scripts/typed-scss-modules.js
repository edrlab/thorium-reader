// typed-scss-modules@8 uses the legacy sass renderSync() API removed in sass 2.
// Alias sass-v1 is the project's pinned v1 copy used only for this CLI.
const sassV1 = require("sass-v1");
const sassV2Path = require.resolve("sass");
require.cache[sassV2Path] = {
  id: sassV2Path,
  filename: sassV2Path,
  loaded: true,
  exports: sassV1,
};
require("typed-scss-modules/dist/lib/cli.js");
