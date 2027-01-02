# Frontend journeys and coverage

Run from the repository root with the locked dependencies and Electron binary installed.
Use a desktop session with space for a 1280 × 800 window plus decorations.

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

The `npm run test:e2e:smoke` command selects three journeys tagged `@smoke`.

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
in an offline renderer. It refreshes the metadata before opening the renewal
and return prompts and checks cancellation of both actions. The
passphrase dialog tests use synthetic requests. These checks cover UI behavior
and do not exercise a live loan service or the LCP engine.
The screen reader tests simulate detection inside Electron and inspect the
accessibility tree and live regions. They do not operate a hardware screen reader.

For failures, inspect the screenshots and launch traces under `dist/frontend-e2e/`.
Uncaught Electron errors are recorded in `profile/main-process-error.txt` and
fail the test even if they occur during shutdown.
Open a trace with the installed Playwright CLI (`node node_modules/playwright/cli.js show-trace <trace.zip>`).
Profiles can contain test credentials and publication data. Do not upload the profile directories.

## Pending regressions

Issue-linked TODOs use Playwright `test.fixme`, `test.step.skip` or Jest `test.skip` / `it.skip`.
Skipped steps leave the rest of their journey active. Re-enable each case with its
production fix. The F7 column-selection check tracked in [#4329](https://github.com/edrlab/thorium-reader/issues/4329)
remains active.

## Pixel positions

Run `npm run test:e2e:layout` after building to select the 40 `@layout` journeys.
They also run with the full frontend and coverage suites. The checks use CSS pixels
relative to the Electron content area, so native window decorations are excluded.
Assertions retry while the layout settles and allow one CSS pixel of rounding.
PDF.js rounds canvas dimensions to its display scale. The PDF page inset and
strikethrough position allow up to two pixels for rounding. Fixed-layout EPUB
zoom accounts for the shift in the center line when a scrollbar appears.

The empty library and fullscreen history controls also compare screenshots
before and after restoring the same state in one session. A mismatch saves
`original.png` and `restored.png` in the journey's output directory. These
checks use the first rendering in the current run as their reference. They
cannot detect a visual change shared by both renderings.

| Screen | Content sizes | Checks |
| --- | --- | --- |
| Empty library | 1100 × 760, 940 × 700, 700 × 600 | Artwork, drop prompt, supported formats and restoration after resizing |
| Library | 1280 × 800, 940 × 700 | Card positions and wrapping, sidebar and table alignment at both horizontal scroll limits |
| Library popovers | 1100 × 760, 940 × 700 | Menu placement above a card and below a row, sort and filter positions, row spacing and format suggestions |
| Publication details | 1160 × 680, 760 × 640 | Header, cover, metadata, Read button, enlarged cover and delete confirmation |
| Imports | 1100 × 760, 700 × 600, 940 × 700, 760 × 640 | Wrapped file names, confirmation buttons, notification stacking, focus insets and reflow after dismissal |
| Application settings | 870 × 750, 960 × 720 | Tab reflow at 125% and 150% Electron zoom, French and Arabic labels, shortcut modifiers and actions |
| Tooltips | Library 940 × 700, reader 1100 × 700 | Search, Close, Zen mode and both page arrows, including the gap to each trigger, arrow direction and window-edge clearance |
| OPDS | 1220 × 780, 760 × 700, 760 × 600 | Feed fields, color selection, expanded help, sticky footer, login errors, shelf actions, search, account dialog and pagination |
| EPUB | 1100 × 700, 960 × 680, 900 × 700, 800 × 640, fullscreen | Toolbar, search results, history, track previews, page arrows, guest viewport, docks and Zen mode |
| Reader settings | 1100 × 700 | Selected tabs, headings, content and dock controls across Text, Display and Advanced |
| Bookmarks and annotations | 960 × 720, 1100 × 720, 840 × 700 | Editor placement, saved cards, quote, color and style controls, margin markers during reflow |
| Fixed layout and RTL | 1100 × 700, 900 × 780, 1100 × 620 | Spread alignment, fit and 200% zoom, image viewer controls and right-to-left column offsets |
| Media | 1100 × 700, 800 × 640, 760 × 640 | Readaloud transport and options, audiobook controls, Divina canvas and mute toggle |
| Reader TTS | 1100 × 700, 1100 × 740, 900 × 740, 1100 × 780 | Playback rate, sentence transport, language and voice lists, sentence and word colors, highlight preview |
| PDF | 1100 × 720, 840 × 700 | Canvas and text alignment, fit and width zoom, strikethrough, spread parity and print thumbnails |

Use `npm run test:e2e:layout -- tooltips.e2e.ts` to isolate tooltip placement
or `npm run test:e2e:layout -- notes.e2e.ts pdfTools.e2e.ts` for notes and PDF geometry.
Use `npm run test:e2e:layout -- speech.e2e.ts` for the three TTS journeys.
They provide three local test voices and inspect utterances in the EPUB webview
with speech output silenced. No installed system voices are required.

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
