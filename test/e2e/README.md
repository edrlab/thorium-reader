# Frontend smoke suite

Run from the repository root with the locked dependencies and Electron binary installed.
Use a desktop session, or a virtual display on Linux as in the pull request workflow.

```sh
npm run build
npm run test:e2e:smoke
npm run test:e2e:smoke -- --repeat-each=3
npm run test:e2e:smoke -- pdf.e2e.ts
```

The Playwright `frontend` project uses one worker and no retries. Each journey starts
an isolated Electron profile with an empty library. A restart reuses only that
test's profile. The native file chooser returns the fixture path once. The import
button, catalog authentication, downloads and reading all run inside Thorium.

- EPUB imports [Accessible EPUB 3](../../projects/opds-progression/fixtures/NOTICE.md),
  selects a quotation using the keyboard and checks the annotation and chapter after restart.
- OPDS starts a [local catalog](../../projects/opds-progression/README.md) on an
  ephemeral loopback port. It exercises failed login, retry, protected acquisition,
  the remote resume prompt and the subsequent reading position upload.
- PDF generates three pages, checks fit and width zoom against the visible canvas,
  validates page navigation and reopens the saved position.

For failures, inspect the screenshots and launch traces under `dist/frontend-e2e/`.
Open a trace with the installed Playwright CLI (`node node_modules/playwright/cli.js show-trace <trace.zip>`).
Profiles can contain test credentials and publication data. Do not upload the profile directories.

## Renderer coverage

```sh
npm run test:e2e:coverage
```

This builds the instrumented app, runs all three journeys and generates
`coverage/e2e/index.html`, `coverage-final.json` and `coverage-summary.json`.
Run `npm run build` again before testing or distributing a regular build.

Coverage is separate from Jest. It includes executable TypeScript and TSX in
`src/renderer` (library, shared UI, reader and PDF), including unvisited modules
at zero. Type declarations, styles, the main process, vendored code and the
navigator preload outside this tree are outside the metric. Assertions on guest
content and layout are still required regardless of line coverage.

The Webpack loader instruments transpiled modules and saves the source maps
and zeroed counters in `dist/e2e-coverage`. The test launcher writes snapshots
per process and webContents to the isolated profile. Later snapshots replace
earlier ones from the same window. The report merges counters by source path
before mapping to TypeScript. It fails if the library, reader or PDF entry
points are missing. Run the entire project for a comparable report.
