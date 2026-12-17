# Thorium profile hosting on Cloudflare Workers

The Worker serves the latest signed profile at `GET /customer/<customer-id>/profile/<name>/download`. The same URL works for installation and automatic updates. Publishing a new release requires no Worker deployment.

**Downloads are public.** Customer and profile names provide no access control. Keep the R2 bucket private. The Worker exposes only `GET` and `HEAD` on the download route. A separate Node.js publisher verifies signed archives and writes to the bucket.

## Thorium University Press test profile

Download the EDRLab development profile at <https://profile.thoriumreader.com/customer/edrlab/profile/thorium-university-dev/download>. The Worker serves the legacy archive to Thorium versions before 3.6 and the current archive to newer versions and browsers.

## Test profile updates with curl

Run [test-update.sh](test-update.sh) from the repository root with Bash and curl. The default mode checks an existing live profile without publishing. Specify the full customer ID and profile name.

```bash
bash projects/customization-profile-server/test-update.sh --check \
  --customer hiperkitap --profile hiperkitap-drm-dev
```

For a complete local test, start `npm run start:customization-profile-server` in another terminal. The script creates the local profile if missing, then tests an update. Relative input paths resolve from your current directory.

```bash
bash projects/customization-profile-server/test-update.sh --local \
  --customer edrlab --profile thorium-university-test \
  --input test/customization/profile/thorium_university_press --env dev
```

**The following command publishes a real update to an existing Cloudflare profile.** Sign in with Wrangler first. The script publishes the supplied folder with a new UTC timestamp in a temporary copy of its manifest. The source folder stays unchanged.

```bash
bash projects/customization-profile-server/test-update.sh --publish \
  --customer hiperkitap --profile hiperkitap-drm-dev \
  --input "../thorium-profile/hiperkitap-drm" --env dev
```

`--env dev` and `--env prod` select the signing key pair under `resources/customization-profile-keys/`. The profile name is used verbatim. For a production release, supply both the production name and `--env prod`. This replaces the old hardcoded `--publish-prod` command.

Both update modes check that each ETag returns 304 before publication, the old ETag returns 200 after publication, and the new ETag returns 304. The expected ETag is the signed `modified` timestamp in Unix seconds, with a `-legacy` suffix for Thorium 3.5.1.

## Run locally

Use Node.js 24.2 or newer and the repository's npm version. Run the following commands at the repository root with its development dependencies installed. The Worker has its own lockfile to keep Wrangler and Miniflare separate from Electron.

```sh
sfw --verbose npm install --prefix projects/customization-profile-server --ignore-scripts --min-release-age=3 --allow-git=root --foreground-scripts
npm run test:customization-profile-server
npm run deploy:cloudflare -- --dry-run
```

Tests run the Worker in workerd with [Miniflare's local R2 storage](https://developers.cloudflare.com/r2/local-development/). Each test process gets an isolated bucket. The tests cover signed profile pairs, conditional downloads, invalid archives, interrupted uploads and concurrent releases. Tests mock the remote Wrangler connection and never contact the live bucket. The dry run bundles the Worker without publishing it.

To try the tracked development fixtures without a Cloudflare account, publish the pair locally once, then start Wrangler.

```sh
npm run publish:customization-profile -- --local --customer edrlab --profile francis --input test/customization/profile/francis.thorium --legacy-input test/customization/profile/francis.legacy.thorium --public-key resources/customization-profile-keys/dev/public.pem
npm run start:customization-profile-server
```

In a second terminal, check the response headers for both formats and revalidate the current release.

```sh
curl -I http://127.0.0.1:8787/customer/edrlab/profile/francis/download
curl -I -A 'EDRLab.ThoriumReader/3.5.1' http://127.0.0.1:8787/customer/edrlab/profile/francis/download
curl -I -H 'If-None-Match: "1764332280"' http://127.0.0.1:8787/customer/edrlab/profile/francis/download
```

Expect `200` with `ETag: "1764332280"`, `200` with `ETag: "1764332280-legacy"` and `304` respectively. The publisher and Wrangler share `projects/customization-profile-server/.wrangler/state/v3`. Restarting Wrangler preserves the objects. Use a fresh profile name to repeat the example with the same timestamp.

## Deploy the Worker

The [Wrangler configuration](wrangler.json) binds the Worker `thorium-profile` to the private bucket `thorium-profile` as `PROFILES`. If using a different bucket, edit `bucket_name` there and use the same name when creating it. Both the Worker and publisher read this configuration.

```sh
npm --prefix projects/customization-profile-server run wrangler -- login
npm --prefix projects/customization-profile-server run wrangler -- r2 bucket create thorium-profile
npm run deploy:cloudflare
```

Create the bucket only once. Use the HTTPS URL printed by Wrangler or a custom domain. The Worker uses the [R2 binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/r2/) directly and needs no S3 credentials or signing keys.

## Deploy both formats from a folder

Run this command from the repository root with a folder containing `manifest.json` and its referenced files. This local example uses the development keys.

```sh
npm run deploy:customization-profile -- --local --customer demo --profile books --input test/customization/profile/romanesco --private-key resources/customization-profile-keys/dev/private.pem --public-key resources/customization-profile-keys/dev/public.pem
```

The command builds the CLI, signs both the current SHA-256 and legacy CRC32 archives, verifies them together and publishes both in one release. It removes the temporary archives after the run. With the local Worker running, use `http://127.0.0.1:8787/customer/demo/profile/books/download`.

Folder deployment appends `/customer/<customer-id>/profile/<name>/download` to `--base-url` and sets that URL as the only `self` link in both signed manifests. The source folder stays unchanged. The base URL defaults to `http://127.0.0.1:8787` with `--local` and is required with `--remote`. Use HTTP or HTTPS without credentials, a query or a fragment. A path prefix is preserved, so configure your proxy to strip it before forwarding requests to the Worker.

For production, follow the [R2 setup](#publish-to-r2) below, supply your Worker's HTTPS base URL and use the key pair trusted by the target reader. Keep signing keys outside the profile folder.

```sh
npm run deploy:customization-profile -- --remote --customer acme --profile books --input ./books --base-url https://profiles.example.org --private-key ./keys/private.pem --public-key ./keys/public.pem
```

This publishes profile data only. Use `npm run deploy:cloudflare` to deploy the Worker code.

## Publish to R2

1. Choose a customer ID (`--customer`) and a profile name (`--profile`). Each is 1–63 lowercase ASCII letters or digits, optionally separated by single hyphens, underscores or periods.
2. Folder deployment generates the update link. When packing separately, use `pack --self-url https://profiles.example.org/customer/acme/profile/books/download` to set it before signing. For initial installation use `thorium://customization-profile/profiles.example.org/customer/acme/profile/books/download` with your host.
3. Keep the same profile identifier for updates. Use the folder command above or [pack the archive separately](../../docs/customization-profile-cli.md#sign-and-verify). Never use development keys for distribution.
4. Sign in with `npm --prefix projects/customization-profile-server run wrangler -- login` and check the account with `npm --prefix projects/customization-profile-server run wrangler -- whoami`. The publisher uses the Wrangler session and a temporary remote R2 binding to `PROFILES`. Your account needs access to Worker preview sessions and the bucket. No S3 keys are required. The deployed Worker configuration stays unchanged.

The following command publishes a prebuilt current archive without a legacy companion.

```sh
npm run publish:customization-profile -- --remote --customer acme --profile books --input ./books.thorium --public-key ./resources/customization-profile-keys/prod/public.pem
```

The publisher requires exactly one of `--local` or `--remote`. It snapshots and verifies the archive before uploading. The release tag is the signed `modified` timestamp, falling back to `created`, in positive Unix seconds rounded down. Future timestamps and releases at or before the published second are rejected. To roll back, re-sign the earlier content with a newer `modified` timestamp.

## Support Thorium versions before 3.6

The folder command includes legacy support automatically. For prebuilt archives, [pack the companion with `--legacy`](../customization-profile-cli/README.md#thorium-v351) and publish both together. Verification requires a matching identifier, timestamp at full precision, `self` URL and signing key. Both archives can omit `self` if updates are disabled.

```sh
npm run publish:customization-profile -- --remote --customer acme --profile books --input ./books.thorium --legacy-input ./books.legacy.thorium --public-key ./resources/customization-profile-keys/prod/public.pem
```

The `EDRLab.ThoriumReader/<version>` product token in the User-Agent selects the format. Versions before 3.6 receive the corresponding legacy CRC32 archive. A release without that companion returns 404 for these clients, even if an older companion exists. Thorium 3.6 prereleases, newer clients and unrecognized agents receive the current SHA-256 archive.

## Release consistency and caching

For each profile the publisher writes immutable archive objects, then updates a small JSON document. Example R2 keys for a paired release are shown below.

```text
acme/books/1738555506-<sha256>.thorium
acme/books/1738555506-legacy-<sha256>.thorium
acme/books/latest.json
```

`latest.json` contains `timestamp`, `current` and optionally `legacy`. The latter two are SHA-256 digests of the complete archives. A [conditional write](https://developers.cloudflare.com/r2/api/s3/conditional-operations/) publishes the release only if the previous pointer is unchanged. If a race occurs, check the winning timestamp before retrying. An interrupted upload may leave unreferenced objects. Retries verify existing bytes before reuse. Keep the pointer and all objects it references when managing retention.

The Worker checks the selected object's R2 checksum and streams it directly. `HEAD` and matching validators use object metadata only for the archive. Missing profiles return 404, unsupported methods return 405 and inconsistent storage returns 502.

The current and legacy ETags are `"1738555506"` and `"1738555506-legacy"` in this example. `If-None-Match` takes precedence over an exact quoted `If-Not-Modified`. Legacy clients may also send their unquoted ISO timestamp in `If-None-Match`. Both formats share a date, so date-only validators cannot distinguish them. The Worker omits `Last-Modified` and `Vary: User-Agent` and sends `Cache-Control: public, no-cache`. Preserve revalidation, the User-Agent and conditional headers in any additional caching rules.
