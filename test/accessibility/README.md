# Accessibility checks

Use the repository's locked dependencies, including the Electron binary and the checked-in EPUB fixture. Run these commands from the repository root.

```sh
npm run build
npm test -- --runTestsByPath test/scripts/a11yAudit.test.ts test/scripts/svgMetadata.test.ts
npm run test:a11y-packaged
```

For a headless Linux machine, run the last command under `xvfb-run -a -s '-screen 0 1600x1200x24'`. Pass Playwright filters after `--` to repeat specific scenarios. For example, `npm run test:a11y-packaged -- deletion.e2e --repeat-each=3` runs each deletion case three times.

The runner stages the production bundles and resources listed in the application manifest in a temporary Electron application. Its test entry point enforces a separate user profile, fixes the UI language and prevents protocol registration. Each launch checks that the application is packaged and Electron matches the lockfile. Set `THORIUM_TEST_ELECTRON` to the executable of a separate stock Electron distribution to use that runtime. The runner removes its own temporary application after the run. The signed installers, OS file picker, physical voices and assistive technologies still need independent testing.

`npm run test:a11y-e2e` runs against the same production bundles using the development launcher. Keep `dist/a11y-report.json` and per-test profiles under `dist/accessibility-e2e` local. The catalog server runs on loopback with synthetic loans, holds and login data. Never use live credentials in the fixtures.

## Windows screen reader check

Start NVDA or Narrator individually. Run the following in PowerShell after building. The tagged tests use actual screen reader detection when the flag is set. In a default automated run, the scenarios that need optimization simulate detection inside their own Electron process.

```powershell
$previous = $env:THORIUM_TEST_SCREEN_READER
try {
    $env:THORIUM_TEST_SCREEN_READER = "1"
    npm run test:a11y-packaged -- --grep "@screen-reader"
} finally {
    $env:THORIUM_TEST_SCREEN_READER = $previous
}
```

Each scenario selects **Yes** on **Optimize for screen reader** at the bottom of a disposable library and checks that an already open reader received the setting. The table test checks both search modes, then toggles optimization off and back on with Ctrl+Shift+F12. It verifies the open reader, the Search button and keyboard focus after each change. A missing invitation fails the check.

The other scenarios cover selection during reflow, bookmark and annotation filters with equal result counts, focus when a card changes page, both deletion paths, repeated storage checks at 400% zoom and interrupted exports. The export tests use test destinations and bypass the native picker. A pass establishes application behavior. Listen separately to confirm speech.

For listening tests, accept the footer invitation in each fresh profile before testing the book. Check the reader switches to scrolling and that table filters have Search buttons. Record browse or scan mode, what each reader says, focus after dismissal and the actual file or saved note. Test paginated layout separately with optimization off.

Repeat these checks with each reader running alone. Keep the desktop unlocked throughout.

1. Open Delete from the book menu and About publication on a disposable title with notes. Listen for one warning with export advice. Tab from Cancel to Yes and press Escape.
2. With F7 on, extend and shrink a selection with Shift+Arrow. Compare the spoken text with the annotation preview and the reader's own selection command.
3. Use Enter and Space on a table title in each supported keyboard mode. For a missing book, dismiss with Escape and Cancel and listen for a direct return to the title.
4. Save an annotation, immediately switch between annotations and bookmarks with their shortcuts and open Export notes. Repeat Enter and Escape three times. Focus should return to Export notes each time.
5. Apply a tag that moves a card to another page. Listen for Filter Options and a single result count. Check for unrelated tab announcements.
6. With Thorium already open, start and stop the screen reader. Check whether the invitation appears and the open windows follow the reported feature changes. Repeat with optimization explicitly disabled.

## Private audit reconciliation

Run the following command with paths to the original export and a new private report outside the checkout. The optional final argument supplies reviewed outcomes.

```sh
npm run test:a11y-audit -- /path/to/audit.zip /path/to/report.json /path/to/reviews.json
```

The parser reads the Pages index and numbered workbooks in memory. It compares page totals and severity counts, checks issue identifiers, and proposes a test file and PR based on the first audit. A proposed suite can cover the component without recreating the audited screen. Rows remain unverified until individually reviewed. Exit code 2 means the report was written with discrepancies. Exit code 1 means invalid input or an output error. Use a fresh output name each time.

For example, the following review file records one retested issue and an independently confirmed duplicate.

```json
{
  "P123-AI1": { "status": "verified", "evidence": "Build, OS, test case and observation" },
  "P123-AI2": { "status": "duplicate", "of": "P123-AI1", "evidence": "Same control and cause" }
}
```

Use `resolved` for prior resolutions or `exception` for auditor-approved exceptions. Include the evidence in either case. A duplicate must refer to a verified or previously resolved finding. Keep original workbooks, issue text, private provider data and review files out of the public repository. Share aggregate results and sanitized test links only.
