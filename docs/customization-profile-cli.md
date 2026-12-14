# Create and verify a customization profile

The standalone CLI creates signed `.thorium` profiles. It requires Node.js 24 or newer and runs without Thorium, Electron, or additional npm packages. See the [developer guide](../projects/customization-profile-cli/README.md#build-and-check) to build it from source.

To create or edit `manifest.json` before packing, use the [standalone offline profile editor](customization-profile-editor.md).

Pass both PEM key files explicitly when packing.

**Upgrading signed profiles** — Thorium and the CLI now require a SHA-256 digest of the resource names and decompressed contents. Older CRC-based signatures are rejected. Rebuild the CLI, then use the original trusted source directory and signing keys to pack and verify a new profile. Older readers that require the CRC-based format also need to be updated.

## Sign and verify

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
