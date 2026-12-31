# DEVELOPERS.md

Technical knowledge base:

* Explore the [documentation folder](./docs/) and the [projects directory](./projects/).
* Read ["AGENTS.md"](./AGENTS.md)! (this may indeed be designated for Ai coding harnesses and LLM brains ... but it is written and maintained by humans for non-Ai software engineers too)

## Running tests

These commands test the Thorium application in `src/`. Use Node.js 24 and the locked root dependencies. Standalone projects under `projects/` keep their own test commands.

| Command | What it runs |
| --- | --- |
| `npm run test:unit` | Unit tests with the Jest cache and up to two workers |
| `npm run test:integration` | SQLite, Redux Saga, IPC, storage, network and profile suites with the same Jest settings |
| `npm run test:watch` | Jest in watch mode, rerunning affected tests after edits |
| `npm run test:changed` | A single Jest run for files affected by uncommitted Git changes |
| `npm run test:e2e` | Electron accessibility and customization tests with one Playwright worker |
| `npm run test:coverage` | One Istanbul report combining both Jest groups |
| `npm run test:ci` | Serial uncached Jest with a fixed seed, a fresh Thorium build and both Electron suites |

### Everyday development

Run both Jest groups with `npm run test:dev`. Pass filters after `--`, for example `npm run test:unit -- iso8601` or `npm run test:integration -- notePresence`. The existing `npm test` and `npm run testFile` commands still run serially without the cache.

Jest follows imports under `src/` and `test/` for watch and changed-file runs. Use the full suite after changing build settings or dynamically loaded resources. Press `a` in watch mode to run all tests and `q` to quit.

Put new Jest tests under `test/`. The integration groups in [jest.config.js](./jest.config.js) include existing database, middleware and saga directories. Elsewhere, use `*.integration.test.ts` or `*.integration.test.tsx` to opt in. Other `*.test.ts` and `*.test.tsx` files run as unit tests.

Open `coverage/index.html` for line-by-line coverage or use `coverage/lcov.info` and `coverage/coverage-final.json` in tooling. The report counts untested TypeScript under `src/` and excludes declarations and `src/third_party/`. Electron runs do not contribute to this report.

### Electron and CI

Use a graphical desktop or Xvfb on Linux. For local Electron tests, run `npm run build` first and rebuild after source changes. Keep the production telemetry secrets unset so the app accepts the development profile key. The Electron command builds the profile CLI automatically.

Use `npm run test:e2e -- --list` to inspect the scenarios, `npm run test:e2e -- --project=accessibility` to run a single project, or `npm run test:e2e -- --grep-invert "@slow"` to skip the [ten-minute retry test](./test/customization/e2e/README.md) locally.

`npm run test:ci` includes the slow test, forbids focused Playwright tests and runs without retries. It uses the project’s Electron binary and requires no separate Chromium download.

## Commit messages

Run `git config --local core.hooksPath .githooks` once per clone to enable the [commit message hook](./.githooks/commit-msg). This replaces the hooks directory Git uses for this repository.

Use a [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) subject such as `fix: handle empty books` or `feat(reader)!: change defaults`. The scope and breaking change marker (`!`) are optional. The hook checks only the first nonblank, non-comment line.
