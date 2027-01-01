# Frontend journeys and coverage

Run from the repository root with the locked dependencies and Electron binary installed.
Use a desktop session with space for a 1280 × 800 window plus decorations.
The Linux pull request workflow uses a 1440 × 900 virtual display.

```sh
npm run build
npm run test:e2e:smoke
npm run test:e2e:smoke -- --repeat-each=3
npm run test:e2e:smoke -- pdf.e2e.ts
npm run test:e2e:layout
npm run test:e2e:frontend
npm run test:e2e:frontend -- --grep "bookmarks"
```

The Playwright `frontend` project uses one worker and no retries. Each journey starts
an isolated Electron profile with an empty library. A restart reuses only that
test's profile. The native file chooser returns the fixture path once. The import
button, catalog authentication, downloads and reading all run inside Thorium.
The test launcher limits Node and Chromium web requests to loopback, including
redirects. The PNB tests route the registry endpoints to the local catalog.

The pull request checks select three journeys tagged `@smoke`.

- EPUB imports [Accessible EPUB 3](../../projects/opds-progression/fixtures/NOTICE.md),
  selects a quotation using the keyboard and checks the annotation and chapter after restart.
- OPDS starts a [local catalog](../../projects/opds-progression/README.md) on an
  ephemeral loopback port. It exercises failed login, retry, protected acquisition,
  the remote resume prompt and the subsequent reading position upload.
- PDF generates three pages, checks fit and width zoom against the visible canvas,
  validates page navigation and reopens the saved position.

The full frontend suite also exercises the following workflows.

| Area | Checks |
| --- | --- |
| Library | File drops, bulk import, grid and table layout, filtering, sorting, tags, deletion, preferences, shortcuts and external storage |
| Catalogs | Local OPDS 1 and 2 feeds, account sign-in, directory lookup, search, pagination, acquisition, account errors and remote reading positions |
| Reading | Keyboard focus, Japanese ruby search, history, landmarks, page labels, fixed-layout spreads, image zoom, docking, Zen mode, fullscreen and progress announcements |
| Notes | Import conflicts, export, filtering, pagination, save recovery, bookmarks and direct editing |
| PDF | Text selection, highlights, search, outlines, print range validation and page layout |
| Media | Synchronized narration, audiobook playback, speech options and Divina reading modes |

Generated books are written under the test output directory. External browser
launches and native speech output are intercepted in the relevant tests.
The loan display test supplies synthetic rights metadata for unprotected books
in an offline renderer. It refreshes the metadata while the renewal prompt is
open, then cancels renewal and return at confirmation. The
passphrase dialog tests use synthetic requests. These checks cover UI behavior
and do not exercise a live loan service or the LCP engine.
The screen reader tests simulate detection inside Electron and inspect the
accessibility tree and live regions. They do not operate a hardware screen reader.

For failures, inspect the screenshots and launch traces under `dist/frontend-e2e/`.
Uncaught Electron errors are recorded in `profile/main-process-error.txt` and
fail the test even if they occur during shutdown.
Open a trace with the installed Playwright CLI (`node node_modules/playwright/cli.js show-trace <trace.zip>`).
Profiles can contain test credentials and publication data. Do not upload the profile directories.

## Pixel positions

Run `npm run test:e2e:layout` after building to select the `@layout` journeys.
They also run with the full frontend and coverage suites. The checks use CSS pixels
relative to the Electron content area, so native window decorations are excluded.
Assertions retry while the layout settles and allow one CSS pixel of rounding.
PDF.js rounds canvas dimensions to its display scale and can vary the top inset
by up to two pixels.

| Screen | Content sizes | Checks |
| --- | --- | --- |
| Library | 1280 × 800, 940 × 700 | Card positions and wrapping, sidebar and table alignment at both horizontal scroll limits |
| Library popovers | 940 × 700 | Sort and filter positions relative to their triggers, row spacing and format suggestions |
| Publication details | 1160 × 680, 760 × 640 | Header, cover, metadata, Read button, enlarged cover and delete confirmation |
| Import notifications | 940 × 700, 760 × 640 | Bottom-left placement, stacking, focus insets, close button and reflow after dismissal |
| Tooltips | Library 940 × 700, reader 1100 × 700 | Search, Close, Zen mode and both page arrows, including the gap to each trigger, arrow direction and window-edge clearance |
| OPDS | 1220 × 780, 760 × 700, 760 × 600 | Feed fields, color selection, expanded help, sticky footer during scrolling and login form placement |
| EPUB | 1100 × 700, 960 × 680, 800 × 640 | Toolbar, footer controls, page arrows, guest viewport, docks and settings modal |
| Reader settings | 1100 × 700 | Selected tabs, headings, content and dock controls across Text, Display and Advanced |
| PDF | 1100 × 720, 840 × 700 | Canvas position, page fit, page width, overflow and text alignment |

Use `npm run test:e2e:layout -- tooltips.e2e.ts` to isolate tooltip placement
or `npm run test:e2e:layout -- reader.e2e.ts` for the EPUB viewport and settings.
For intentional layout changes, review the affected coordinates against the new
design and update the corresponding expectations.

## Renderer coverage

```sh
npm run test:e2e:coverage
```

This builds the instrumented app, runs the frontend, accessibility and
customization projects, and generates
`coverage/e2e/index.html`, `coverage-final.json` and `coverage-summary.json`.
The coverage run skips the customization retry test tagged `@slow`, which
waits ten minutes. The ordinary `npm run test:e2e` includes it.
Run `node scripts/e2e-coverage-report.cjs --check` after the coverage run
to enforce the 90% line target. It exits unsuccessfully below the target
and prints how many additional executable lines need to be covered.
Run `npm run build` again before testing or distributing a regular build.

Coverage is separate from Jest. It includes executable TypeScript and TSX in
`src/renderer` (library, shared UI, reader and PDF), including unvisited modules
at zero. Type declarations, styles, the main process, vendored code and the
navigator preload outside this tree are outside the metric. Assertions on guest
content and layout are still required regardless of line coverage.

The Webpack loader instruments transpiled modules and saves the source maps
and zeroed counters in `dist/e2e-coverage`. The test launcher writes snapshots
per process and webContents to the isolated profile. Later snapshots replace
earlier ones from the same window. Customization tests collect before each
restart and copy their counters to the test output before removing their
temporary profiles.

The coverage command assigns a unique ID to the run and collects snapshots
only after both the build and Playwright succeed. It rejects snapshots from
another run, projects with no snapshots and missing library, reader or PDF
entry points. It merges counters by source path before mapping to TypeScript.
A targeted or interrupted Playwright run cannot be turned into a report with
`--collect`. The `--check` command reads the saved report from a completed run.

## Combined frontend line coverage

Use `npm run test:frontend:coverage` for the Electron projects followed by
Jest and a combined 90% line check. The Jest stage runs the full suite, including
integration tests for annotation archives and profile hydration. Only hits in
`src/renderer` contribute to the frontend report. Jest exercises additional
paths such as restoring legacy settings, interrupted focus changes and dialog
error recovery. This includes the standalone catalog header without an options
menu and the development-only registry. To run just the Jest stage, use
`npm run test:renderer:coverage`.

The combined report is written to `coverage/frontend-lines.json`. It counts each
executable source line in the E2E report once, recording how many are exercised
by Electron, how many more are exercised by Jest and which lines remain uncovered.
The two toolchains emit different JavaScript, so the summary matches original
TypeScript paths and line numbers. Statement, branch and function counts remain
separate. Run both suites in the same checkout without editing the sources
between runs. `node scripts/frontend-coverage-report.cjs --check` rechecks those
two saved reports without changing the E2E results. Each stage clears its prior
report and the combined result when it starts. The checks reject incomplete
reports, changed report data and changes to renderer TypeScript since collection.
Rerun the affected suites after test changes and rerun both after editing the renderer.
