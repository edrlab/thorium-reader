# Create and verify a customization profile

The standalone CLI creates signed `.thorium` profiles. It requires Node.js 24 or newer and runs without Thorium, Electron, or additional npm packages. See the [developer guide](../projects/customization-profile-cli/README.md#build-and-check) to build it from source.

To create or edit `manifest.json` before packing, use the [standalone offline profile editor](customization-profile-editor.md).

Start with an unsigned `manifest.json` and your local resources. The `pack` command generates `contentHashAlgorithm`, `contentHash`, and `signature`. The signature covers the algorithm identifier and the digest. The only supported [content hash format](../projects/customization-profile-cli/README.md#format-compatibility) is `sha256-v1`.

## Upgrade an existing profile

Thorium and the CLI reject signed profiles with a missing or unknown `contentHashAlgorithm`. This includes older SHA-256 packages without the identifier and CRC-based packages. Adding the field by hand invalidates the existing signature.

Rebuild the CLI, then pack and verify a new archive from the original trusted source files using your signing keys. Keep the profile identifier and manifest schema version. For an update, set `modified` to a later ISO 8601 timestamp so Thorium selects the new package. Update any readers that require the old CRC-based format.

To offer automatic updates, include a link with `rel: "self"` in the installed manifest and publish the signed archive at its URL. Thorium checks that URL on activation, at most once every ten minutes per profile. The endpoint must work without the reader's OPDS credentials or session cookies. Thorium verifies the archive before replacing the installed file and requires the same identifier and a strictly later timestamp.

An automatic update to the active profile refreshes the library and open reader windows in place. Readers keep their settings and reading positions. A custom screen stays open if its link is still available for the current language. Otherwise, Thorium returns to Home. An open welcome screen refreshes too. A closed welcome screen stays closed until the next activation or startup, subject to the reader's welcome preference. The update does not trigger a catalog login.

Keep using relative paths for bundled resources. Thorium adds the verified content revision to internal resource URLs, so you can reuse filenames across releases. Old internal URLs expire when the content changes. Books already imported into the library are unaffected.

Keep the same work identifier, media type and relative path for an unchanged book. Thorium compares the verified file digest with the one recorded at import, so replacing the book at the same path makes the new edition available. For older imports without a digest, Thorium can only match the stored identifiers and path. An open book dialog refreshes if the same work remains in the same position with a unique identifier. Otherwise it closes.

Use absolute URLs for remote publication links and covers. Thorium treats URLs beginning with `//` as HTTPS.

Manual imports also keep the newest version. Importing an older copy or an identical copy activates the installed profile. If the timestamp is the same but the manifest or resources differ, Thorium reports a conflict and leaves the installed profile unchanged. Advance `modified` before signing any changed content.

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

The output must end in `.thorium`, its parent directory must exist, and existing files are never overwritten. Choose a new filename when repeating the example. For all options, run `node "$cli" --help`.

Only files referenced by the manifest's images, links, and publication images or links are packaged. Declare assets used only by HTML or CSS in the manifest as well. Remote URLs are preserved without downloading them. See [profile screens](customization-profile-screens.md) for HTML and CSS requirements.
