# Standalone customization profile CLI

Standalone profile packer/verifier for Node.js 24+. [Bash usage](../../docs/customization-profile-cli.md).

## Build and check

From the repository root, with development dependencies installed:

```bash
npm run build:customization-profile-cli
npm run check:customization-profile-cli
npm run test:customization-profile-cli
```

Build output is `scripts/thorium-profile.cjs` (generated and Git-ignored). Tests cover standalone execution, archive integrity, and rejection of legacy signatures.

## Constraints

`build.mjs` emits one esbuild CommonJS bundle, rejecting external npm dependencies and Thorium runtime imports. Use `#profile-cli/*` internally and `readium-desktop/*` for the shared manifest schema, types, and Node.js profile archive verifier. Relative source imports are prohibited.

Keys live under [resources/customization-profile-keys](../../resources/customization-profile-keys/). The development pair is public test data. Production `public.pem` is tracked; `prod/private.pem` is Git-ignored. Docker excludes private PEMs. The CLI requires explicit key paths; the app build embeds only the selected public key and excludes the key directory from copied assets.

## Format compatibility

Every current signed manifest must declare `"contentHashAlgorithm": "sha256-v1"`. This identifier specifies the entire resource hashing procedure below. The top-level `version` describes the manifest schema and `signature.algorithm` identifies the signature scheme. Current Thorium and the CLI's primary verification input require this identifier. [Repack older profiles](../../docs/customization-profile-cli.md#upgrade-an-existing-profile) even if they already use SHA-256.

For [paired publication](../customization-profile-server/README.md#support-thorium-versions-before-36), `verify --legacy-input <legacy.thorium>` additionally checks a signed CRC32 companion against the verified current archive. The companion must omit `contentHashAlgorithm` and use the legacy SHA-1 digest of the resource CRC32 values in ZIP order.

By default the CLI sets `contentHashAlgorithm` and `contentHash` before signing. It signs the UTF-8 bytes of `JSON.stringify(manifest)` with only the top-level `signature` omitted, using ECDSA P-521 with SHA-256. Preserve JSON property order when verifying. The `signature` object contains the public PEM, hex signature, and `ECKeyValue` identifier. The CLI verifies the temporary archive before creating the destination.

### Thorium v3.5.1

`pack --legacy` omits `contentHashAlgorithm` and retains the same manifest signature scheme. Starting with `|`, append each ZIP entry's unsigned CRC32 in unpadded lowercase hex followed by `|`, in archive order, skipping the root `manifest.json`. The lowercase hex SHA-1 digest of that string is `contentHash`. A manifest-only archive hashes just `|`. CRC32 collisions allow resource substitutions, so use this format only for older readers. The primary `verify --input` archive must use the current format.

### sha256-v1

Compute `contentHash` over every ZIP entry except the root `manifest.json`.

1. Normalize relative ZIP paths with POSIX rules and Unicode NFC. Reject absolute paths, backslashes, parent traversal, NUL characters, and duplicate normalized names, including duplicate manifests.
2. Sort the entries by the bytes of their normalized UTF-8 names.
3. For each entry, concatenate the name's byte length as a four-byte unsigned big-endian integer, the UTF-8 name, and the 32 raw bytes of the SHA-256 digest of its decompressed content.
4. Hash the concatenated records with SHA-256 and encode the result as lowercase hex. A manifest-only archive uses the digest of the empty byte string.

For example, a signed profile with no resource entries has these top-level fields, shown here as an excerpt.

```json
{
    "version": 1,
    "contentHashAlgorithm": "sha256-v1",
    "contentHash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
}
```

ZIP order and compression do not affect the result. CRC32 is checked separately for ZIP corruption.
