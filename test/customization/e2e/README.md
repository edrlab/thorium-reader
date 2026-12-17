# Profile self-update end-to-end tests

Run these commands from the repository root with Node.js 24 or newer, the project dependencies installed and a graphical desktop available. Linux CI can use a virtual display such as Xvfb.

```sh
npm run build
npm run test:profile-e2e
```

Use the local build with the development public key. Leave the production telemetry secrets unset when building. Rebuild after changing Thorium source code. The test command rebuilds the profile CLI and launches the repository's Electron binary through Playwright.

The automatic retry test takes ten minutes because it uses the real main-process timer. To run just the shorter tests or a single scenario, use a Playwright filter.

```sh
npm run test:profile-e2e -- --grep-invert "@slow"
npm run test:profile-e2e -- --grep "OPDS session isolation"
npm run test:profile-e2e -- filesystem.e2e.ts
npm run test:profile-e2e -- logos.e2e.ts
```

## Optional online LCP test

The `@lcp` test imports [The Waste Land](https://www.edrlab.org/public/feed/the-waste-land/the-waste-land.lcpl) through Thorium and unlocks it in the library. It requires a build with the native LCP module at `dist/external-assets/lcp.node` and network access to EDRLab's sample and licensing services. The test uses an isolated library. Thorium may register the test device with the license server.

Set `THORIUM_TEST_LCP_PASSPHRASE` in your shell to the public sample passphrase in [EDRLab's testing instructions](https://www.edrlab.org/readium-lcp/testing-readium-lcp-compliant-devices/), then run

```sh
npm run test:profile-e2e -- publicationRanges.e2e.ts --grep "@lcp"
```

With the variable unset, Playwright skips this test before fetching the license. With it set, a missing native module, failed import or unlock fails the test. The test compares byte ranges with full responses for both encrypted stylesheets and the injected XHTML chapter on both publication schemes.

## What runs

| Suite | Coverage |
| --- | --- |
| [Updates](updates.e2e.ts) | Startup with a damaged archive, interrupted transfer cleanup, manual checks, partial downloads, focus, identifier and version checks, signature verification, inactive failures, manual retry and cooldown |
| [HTTP](http.e2e.ts) | ETag and Last-Modified revalidation, invalid 304 responses, variants, future dates, changed self URLs, redirects, large error responses and OPDS cookie isolation |
| [Lifecycle](lifecycle.e2e.ts) | File import, identical reinstall, deletion and shutdown during transfer, restart and switching away before a retry |
| [Filesystem](filesystem.e2e.ts) | Paused and abandoned copies, repair, rapid replacements during a download, case-only renames, directory recreation and rejection of linked directories |
| [Live refresh](live.e2e.ts) | Welcome and custom screens, logo revision URLs, library and reader themes with an open EPUB, and matching imported books after a profile update |
| [Logos](logos.e2e.ts) | Profile asset GET and HEAD requests, missing entries, byte ranges, square and wide logos in settings and the sidebar, window size and pixel density changes, SVG preference, partial dimensions, manifest order and live logo removal |
| [Publication ranges](publicationRanges.e2e.ts) | Byte-for-byte comparisons against CSS and injected XHTML, unsatisfiable ranges and HEAD through `thoriumhttps` and `httpsr2`, plus HEAD on static and injected PDF.js assets |
| [Automatic retry](retry.e2e.ts) | A transient failure followed by a successful automatic check after ten minutes |

Profile update tests build their own manifests and signed editions with distinct identifiers. The publisher listens on a random loopback port. Cases that need a specific sequence hold the HTTP response until the UI or filesystem reaches the expected state.

Run the filesystem cases on Windows, macOS and Linux to exercise each platform's native watcher. The linked-directory test creates a junction on Windows and a directory symlink on macOS and Linux. The recovery cases can each take a full 30-second scan interval.

The [Electron entry point](electron.cjs) requires an isolated user data directory, suppresses system protocol registration and selects English for stable accessible names. The tests drive the built library and reader through the UI and check received HTTP requests and installed files. Teardown closes the app and removes the temporary user data.

Open `dist/profile-e2e/` to inspect generated manifests, resources and signed `.thorium` files by scenario. Playwright clears that directory on the next run. The self URLs only work during the test that owns the publisher. Use `--output` to keep separate runs in different directories.
