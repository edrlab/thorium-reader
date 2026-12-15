# Thorium profile hosting on Cloud Run

`GET /<customer>/<profile-name>/download` serves the latest signed `.thorium` archive. The URL stays the same across releases. `HEAD` returns the headers without fetching the archive.

The Cloud Run service is public and read-only. **Only publish profiles intended for public download.** Customer and profile names identify files and provide no access control. Publishers upload directly to a dedicated private [Artifact Registry Docker repository](https://docs.cloud.google.com/artifact-registry/docs/reference/docker-api) using [ORAS](https://oras.land/docs/commands/oras_push/). The server image contains two Node.js modules and needs no signing keys or npm dependencies.

## Deploy

Run these Bash commands from the repository root with an authenticated Google Cloud CLI. Replace `my-project-id` and choose a region. The [Cloud Run source deployment guide](https://docs.cloud.google.com/run/docs/deploying-source-code) lists the required permissions, including `roles/run.builder` for the build service account.

```bash
PROJECT=my-project-id
REGION=europe-west1
REPO=thorium-profiles
HOST="$REGION-docker.pkg.dev"
export PROFILE_REGISTRY="$HOST/$PROJECT/$REPO"
READER="profile-reader@$PROJECT.iam.gserviceaccount.com"

gcloud services enable --project="$PROJECT" run.googleapis.com \
  artifactregistry.googleapis.com cloudbuild.googleapis.com iam.googleapis.com
gcloud artifacts repositories create "$REPO" --project="$PROJECT" \
  --location="$REGION" --repository-format=docker --immutable-tags
gcloud iam service-accounts create profile-reader --project="$PROJECT"
gcloud artifacts repositories add-iam-policy-binding "$REPO" --project="$PROJECT" \
  --location="$REGION" --member="serviceAccount:$READER" --role=roles/artifactregistry.reader
```

Give the publishing identity [Artifact Registry Writer](https://docs.cloud.google.com/artifact-registry/docs/docker/pushing-and-pulling) on this repository. Keep the Cloud Run container builds in the separate repository managed by source deployment. Deploy with the reader identity and [public invocation enabled](https://docs.cloud.google.com/run/docs/authenticating/public) so Thorium can fetch updates without credentials.

```bash
gcloud run deploy thorium-profiles --project="$PROJECT" --region="$REGION" \
  --source=projects/customization-profile-server --service-account="$READER" \
  --set-env-vars="PROFILE_REGISTRY=$PROFILE_REGISTRY" --no-invoker-iam-check
BASE=$(gcloud run services describe thorium-profiles --project="$PROJECT" \
  --region="$REGION" --format='value(status.url)')
echo "$BASE/acme/books/download"
```

The service listens on `0.0.0.0:$PORT` (default 8080) and obtains short-lived access tokens from the [Cloud Run metadata server](https://docs.cloud.google.com/run/docs/securing/service-identity). Only the publisher needs ORAS.

## Publish a profile

1. Pick a customer and profile name. Each is 1–63 lowercase ASCII letters or digits, optionally separated by single hyphens, underscores or periods. For automatic updates, add a link like this to the manifest's `links` array before signing. Replace the example origin with the deployed service URL.

   ```json
   { "rel": "self", "href": "https://profiles.example.org/acme/books/download" }
   ```

2. [Pack the archive](../../docs/customization-profile-cli.md#sign-and-verify) with the signing key trusted by the target Thorium build. Keep the same manifest `identifier` for updates. Advance `modified` by at least one whole second per release.
3. Use Node.js 24.2 or newer, the repository's development dependencies, and the ORAS CLI with OCI 1.1 support. Authenticate as the publisher and supply the matching public key. The npm command builds the verification CLI first.

   ```bash
   gcloud auth print-access-token | oras login -u oauth2accesstoken --password-stdin "$HOST"
   npm run publish:customization-profile -- --customer acme --profile books \
     --input ./books.thorium --public-key ./resources/customization-profile-keys/prod/public.pem
   ```

The publisher verifies a snapshot of the archive and pushes those bytes as a single `application/vnd.edrlab.thorium+zip` layer. It derives the tag from the signed `modified` value, falling back to `created`, in Unix seconds rounded down. Future dates and nonpositive tags are rejected. [Immutable tags](https://docs.cloud.google.com/artifact-registry/docs/docker/names) prevent replacing a release within the same second.

For example, `2025-02-03T04:05:06Z` produces `$PROFILE_REGISTRY/acme/books:1738555506`. The server chooses the largest valid timestamp across all tag pages on each request. Uploading an older build leaves the current release in place. To restore older content, sign it again with a newer `modified` value. No Cloud Run redeployment is needed.

## Support Thorium versions before 3.6

For both installation and updates, the server reads the major and minor version of the `EDRLab.ThoriumReader/<version>` product token in the User-Agent. Release lines before 3.6, including `3.5.10` and `3.5.1-beta.1`, receive the legacy CRC32 archive. The 3.6 line (including prereleases), later versions and requests without a recognized version receive the current archive.

To publish both formats, use this command **instead of** the current-only command above. Supply a current archive and its legacy-signed companion.

```bash
npm run publish:customization-profile -- --customer acme --profile books \
  --input ./books.thorium --legacy-input ./books.legacy.thorium \
  --public-key ./resources/customization-profile-keys/prod/public.pem
```

Before uploading either snapshot, the publisher checks both signatures against the supplied public key, verifies each archive's content hash and requires matching profile identifiers, release timestamps and `self` URLs. The release time (`modified` or `created`) must match before rounding to seconds. Both profiles can omit `self` if updates are disabled.

The publisher uploads `1738555506-legacy` first and then `1738555506` in the same customer/profile repository. Only the numeric tag makes the release visible. The two pushes are separate operations. If the second fails, the immutable companion can remain in the registry. Check the existing tags before retrying.

A legacy request for a release with no matching companion returns HTTP 404, even if an older companion exists. Thorium 3.5.1 sends the installed manifest's unquoted ISO timestamp in `If-None-Match`. Only legacy requests can use this form. The server checks that the companion exists before comparing the timestamp at Unix-second precision.

## Check downloads and updates

```bash
URL="$BASE/acme/books/download"
curl -fsS -D - -o downloaded.thorium "$URL"
ETAG=$(curl -fsSI "$URL" | awk 'tolower($1) == "etag:" {print $2}' | tr -d '\r')
curl -fsSI -H "If-None-Match: $ETAG" "$URL"
curl -fsSI -A 'EDRLab.ThoriumReader/3.5.1' "$URL"
curl -fsSI -A 'EDRLab.ThoriumReader/3.5.1' -H "If-None-Match: $ETAG" "$URL"
```

The example release has distinct ETags for the current archive (`"1738555506"`) and its legacy companion (`"1738555506-legacy"`). A matching `If-None-Match` returns HTTP 304 with the selected ETag and no body. Sending the current ETag with the legacy User-Agent returns HTTP 200 with the legacy ETag. When `If-None-Match` is absent, the service also accepts an exact quoted ETag in `If-Not-Modified`.

The service sends `Cache-Control: public, no-cache` on 200 and 304 responses. Caches must revalidate before reuse. Preserve this policy and forward the original User-Agent and conditional headers through any proxy or CDN. Omitting `Vary: User-Agent` lets Thorium reuse its ETag. Both formats share a release date, so the service omits `Last-Modified` and ignores `If-Modified-Since` and date or numeric values in `If-Not-Modified`.

An unknown profile returns 404. Unsupported methods on the download route return 405.

Use `thorium://customization-profile/profiles.example.org/acme/books/download` for initial installation, replacing the host with your own.

## Local checks

```bash
npm run test:customization-profile-server
PROFILE_ACCESS_TOKEN="$(gcloud auth print-access-token)" npm run start:customization-profile-server
```

Tests use a local HTTP server, simulated registry responses and temporary signed archives. Local startup uses the same `PROFILE_REGISTRY` as deployment. Set `PROFILE_ACCESS_TOKEN` only for local testing and restart with a fresh token when it expires.
