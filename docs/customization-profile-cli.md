# Create and verify a customization profile

The standalone CLI creates signed `.thorium` profiles. It requires Node.js 24 or newer and runs without Thorium, Electron, or additional npm packages. See the [developer guide](../projects/customization-profile-cli/README.md#build-and-check) to build it from source.

To create or edit `manifest.json` before packing, use the [standalone offline profile editor](customization-profile-editor.md).

Use [`npm run deploy:customization-profile`](../projects/customization-profile-server/README.md#deploy-both-formats-from-a-folder) to sign, verify and publish both current and legacy archives from one source folder to local or remote R2.

Folder deployment requires `--base-url` with `--remote` and defaults to `http://127.0.0.1:8787` with `--local`. Use HTTP or HTTPS without credentials, a query or a fragment. The command preserves any path prefix and appends `/customer/<customer-id>/profile/<name>/download` to generate the update URL for both archives.

For standalone packing, pass the full URL to `pack --self-url https://profiles.example.org/customer/acme/profile/books/download`. Use HTTP or HTTPS without credentials or a fragment. Both commands replace existing `rel: "self"` links with one signed link and leave the source `manifest.json` unchanged.

Start with an unsigned `manifest.json` and your local resources. By default, `pack` generates `contentHashAlgorithm`, `contentHash`, and `signature`. The signature covers the algorithm identifier and the digest. The default [content hash format](../projects/customization-profile-cli/README.md#format-compatibility) is `sha256-v1`.

## Package for Thorium v3.5.1

Use the signing key pair trusted by the target reader and a separate output file.

```bash
node scripts/thorium-profile.cjs pack --legacy --input ./profile --output ./legacy.thorium \
  --private-key ./private.pem --public-key ./public.pem
```

The legacy CRC32 format provides weaker resource integrity. Current Thorium and the CLI's primary `verify --input` argument reject it. Omit `--legacy` for current readers.

## Upgrade an existing profile

Thorium and the CLI reject signed profiles with a missing or unknown `contentHashAlgorithm`. This includes older SHA-256 packages without the identifier and CRC-based packages. Adding the field by hand invalidates the existing signature.

Rebuild the CLI, then pack and verify a new archive from the original trusted source files using your signing keys. Keep the profile identifier and manifest schema version. For an update, set `modified` to a later ISO 8601 timestamp so Thorium selects the new package. Update any readers that require the old CRC-based format.

For initial installation, `thorium://customization-profile/example.org/books.thorium` downloads `https://example.org/books.thorium?thoriumdesktop=3.6.0-beta.1` when running Thorium 3.6.0-beta.1. Thorium sends its URL-encoded version in `thoriumdesktop` on the initial GET for both imports and updates. The signed `self` link stays unchanged. The hosting Worker ignores this parameter and selects the archive format from the User-Agent.

Remote imports require HTTPS. Both imports and updates reject embedded credentials and HTTPS-to-HTTP redirects. Their download endpoints must work without OPDS authentication or session cookies.

To offer automatic updates, include an HTTP(S) link with `rel: "self"` in the installed manifest and publish the signed archive at that URL. Thorium checks the active profile at startup and on activation, at most once every ten minutes per profile. Thorium verifies the archive before replacing the installed file and requires the same identifier and a strictly later timestamp.

To avoid transferring unchanged archives, serve the file directly at the self URL with an `ETag` that changes whenever the file changes. If an entity tag is unavailable, supply a `Last-Modified` date no later than the response's `Date`. Return HTTP 304 for an unchanged conditional request and HTTP 200 with the complete signed file otherwise. The manifest timestamp still determines which version Thorium installs.

Thorium keeps the validator for the current installation during this session after verifying an identical archive or installing an update. Later requests to the same URL can use `If-None-Match` or `If-Modified-Since`. Thorium drops these headers on redirects and skips validator reuse when `Vary` specifies anything other than `Accept-Encoding`, including `Accept-Language` or `*`.

In **Settings → Profiles**, choose **Check for updates** to check any installed profile with an update URL immediately, even if another profile is active. The check leaves the selected profile unchanged. The result and last check time appear in the same row. If a check is already running, Thorium shares that request.

After a temporary network failure, Thorium schedules one retry in ten minutes for the active profile. Switching away, replacing the profile or removing it cancels that retry. You can also choose **Try again**. Thorium keeps the installed profile if verification fails or the provider offers an older or conflicting version.

An update to the active profile refreshes the library and open reader windows in place. Readers keep their settings and reading positions. A custom screen stays open if its link is still available for the current language. Otherwise, Thorium returns to Home. An open welcome screen refreshes too. A closed welcome screen stays closed until the next activation or startup, subject to the reader's welcome preference. The update does not trigger a catalog login.

Keep using relative paths for bundled resources. Thorium adds the verified content revision to internal resource URLs, so you can reuse filenames across releases. Old internal URLs expire when the content changes. Books already imported into the library are unaffected.

Keep the same work identifier, media type and relative path for an unchanged book. Thorium compares the verified file digest with the one recorded at import, so replacing the book at the same path makes the new edition available. For older imports without a digest, Thorium can only match the stored identifiers and path. An open book dialog refreshes if the same work remains in the same position with a unique identifier. Otherwise it closes.

Use absolute URLs for remote publication links and covers. Thorium treats URLs beginning with `//` as HTTPS.

Manual imports also keep the newest version. Importing an older copy or an identical copy activates the installed profile. If the timestamp is the same but the manifest or resources differ, Thorium reports a conflict and leaves the installed profile unchanged. Advance `modified` before signing any changed content.

## Replace an installed file externally

If you manage profiles outside Thorium, write the complete signed archive to a temporary file ending in `.part` inside `custom-profiles`. Close it and rename it to the final `.thorium` name in the same directory. Use a regular directory and regular files. Thorium skips symbolic links and Windows directory junctions.

Thorium watches for changes and checks the directory every 30 seconds to recover missed events. When an installed archive becomes invalid during a copy, Thorium rechecks it after one, three and seven seconds. During that time, Thorium keeps the previous selection and blocks reads from the changed archive. If the file remains invalid, Thorium falls back to the default profile when the affected profile was active. Repairing the file makes it available for selection again.

## Test self-updates in Electron

The [Playwright suite](../test/customization/e2e/README.md) builds a signed profile for each scenario and runs the desktop app against a local publisher. From a development checkout with Node.js 24 or newer and dependencies installed, run `npm run build` and then `npm run test:profile-e2e`. One test waits for the full ten-minute automatic retry.

## Sign and verify

Supply both PEM key files when packing. The example uses public development keys for testing only. For distribution, use the signing key pair trusted by your target Thorium build.

```bash
cd /path/to/thorium-reader
cli="$PWD/scripts/thorium-profile.cjs"
input="$PWD/test/customization/profile/thorium_university_press"
key_dir="$PWD/resources/customization-profile-keys/dev"

output_dir="$PWD/projects/customization-profile-cli/dist/generated"
mkdir -p "$output_dir"
output="$output_dir/my-profile.thorium"

node "$cli" pack \
  --input "$input" \
  --output "$output" \
  --private-key "$key_dir/private.pem" \
  --public-key "$key_dir/public.pem"

node "$cli" verify \
  --input "$output" \
  --public-key "$key_dir/public.pem"
```

Packing prints `OUTPUT= <absolute filename>`; verification prints `VERIFIED= <filename>`. Both return exit code 0 on success. Errors go to stderr and return exit code 1.

Add `--print-timestamp` to `verify` to print only the verified manifest's `modified` timestamp, or `created` if `modified` is absent.

For [paired publication](../projects/customization-profile-server/README.md#support-thorium-versions-before-36), add `--legacy-input ./books.legacy.thorium` to `verify`. The primary `--input` must still be a current archive. The CLI checks the companion's signature with the same public key, its legacy content hash, and the matching identifier, release timestamp and self URL.

The output must end in `.thorium`, its parent directory must exist, and existing files are never overwritten. Choose a new filename when repeating the example. For all options, run `node "$cli" --help`.

Only files referenced by the manifest's images, links, and publication images or links are packaged. Declare assets used only by HTML or CSS in the manifest as well. Remote URLs are preserved without downloading them. See [profile screens](customization-profile-screens.md) for HTML and CSS requirements.
