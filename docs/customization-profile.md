# Thorium customization profiles

A customization profile lets you distribute branding, welcome pages, catalogs and books in one signed `.thorium` archive. Start with a folder containing an unsigned [`manifest.json`](#create-a-manifest-offline) and the local files it references.

## Quick start

Run these commands from the repository root in Bash or Git Bash with Node.js 24.2+, npm 12+ and curl. [Install the dependencies](#install-dependencies) once. This example uses the [Romanesco sample](../test/customization/profile/romanesco/) and **public development keys for local testing only**. To test your own profile, change `input` to your folder.

### 1. Build and check the CLI

```bash
npm run build:customization-profile-cli
npm run check:customization-profile-cli
```

### 2. Test the tools

```bash
npm run test:customization-profile-cli
npm run test:customization-profile-server
```

These tests use fixtures. To check your own files before packing, open the manifest in the editor and use [Folder check](#folder-check).

### 3. Pack and verify the profile

```bash
input=test/customization/profile/romanesco
keys=resources/customization-profile-keys/dev
cli=scripts/thorium-profile.cjs
mkdir -p projects/customization-profile-cli/dist
out=$(mktemp -d projects/customization-profile-cli/dist/run.XXXXXXXX)

node "$cli" pack --input "$input" --output "$out/demo.thorium" \
  --self-url http://127.0.0.1:8787/customer/demo/profile/books/download \
  --private-key "$keys/private.pem" --public-key "$keys/public.pem"
node "$cli" verify --input "$out/demo.thorium" --public-key "$keys/public.pem"
```

Look for `OUTPUT=` and `VERIFIED=`. To check the appearance, import the archive into a Thorium build that trusts the development key and inspect the theme, logo and any custom pages.

### 4. Deploy locally and check the download

In the same terminal, deploy from the folder. This builds and verifies **both** archive formats with a local update URL. It leaves your source files and the archive from step 3 untouched.

```bash
npm run deploy:customization-profile -- --local --customer demo --profile books \
  --input "$input" --private-key "$keys/private.pem" --public-key "$keys/public.pem"
npm run start:customization-profile-server
```

After `Published demo/books at <timestamp> (local)` and Worker startup, run this in another terminal. Expect `200` and an `ETag` matching the published timestamp.

```bash
curl -I http://127.0.0.1:8787/customer/demo/profile/books/download
```

In Thorium, choose **Settings → Profiles → Check for updates** for the imported profile. The local Worker should report the same release. To repeat the deployment, use a fresh profile name or set `modified` to the current UTC time, at least one second after the last release. You can also [test an update locally](#test-profile-updates-with-curl).

### 5. Deploy to Cloudflare

**This publishes a public download.** [Set up the Worker and sign in](#deploy-the-worker) first. Replace the sample names, source folder, HTTPS domain and key paths. Use the production key pair trusted by the target reader. Keep the private key outside the profile folder and out of version control.

```bash
npm run deploy:customization-profile -- --remote --customer acme --profile books \
  --input ./books --base-url https://profiles.example.org \
  --private-key ./keys/private.pem --public-key ./keys/public.pem
curl -I https://profiles.example.org/customer/acme/profile/books/download
```

Confirm the live `ETag` matches the published timestamp. Share `thorium://customization-profile/profiles.example.org/customer/acme/profile/books/download` with your own host, customer and profile name. Thorium requests the compatible format automatically.

## Reference

- [Install dependencies](#install-dependencies) · [Create a manifest offline](#create-a-manifest-offline) · [Design profile screens](#design-profile-screens)
- [Sign and verify](#sign-and-verify) · [Upgrade an existing profile](#upgrade-an-existing-profile) · [Format compatibility](#format-compatibility)
- [Host profiles on Cloudflare](#host-profiles-on-cloudflare) · [Publish prebuilt archives](#publish-prebuilt-archives) · [Test profile updates](#test-profile-updates-with-curl)
- [How Thorium installs and updates profiles](#how-thorium-installs-and-updates-profiles) · [Developer checks](#developer-checks) · [Architecture](customization-profile-architecture.md)

## Install dependencies

The repository uses [Socket Firewall](../.agents/skills/sfw/SKILL.md) (`sfw`). Install the root development dependencies to build the tools. The Worker and publisher have their own lockfile to keep Wrangler and Miniflare separate from Electron.

```bash
sfw --verbose npm install --ignore-scripts --min-release-age=3 --allow-git=root --foreground-scripts
sfw --verbose npm install --prefix projects/customization-profile-server --ignore-scripts --min-release-age=3 --allow-git=root --foreground-scripts
```

The [offline editor](#create-a-manifest-offline) needs only a browser. Once built, `scripts/thorium-profile.cjs` runs with Node.js 24+ without Thorium, Electron or additional npm packages.

## Create a manifest offline

Open the [online editor](https://edrlab.github.io/thorium-reader/thorium-profile-editor.html) or open [`scripts/thorium-profile-editor.html`](../scripts/thorium-profile-editor.html) directly in a browser. You can copy this single HTML file anywhere and use it offline. It does not upload data or require installation.

1. Enter a unique profile identifier URI, such as `thorium-manifest://org.example.my-profile`. Keep the identifier when updating the same profile.
2. Enter the title and description. Use **Translations** to enter separate values by language, such as `en` and `fr`.
3. Check the creation timestamp and optionally enter a modification timestamp. Use ISO 8601 timestamps with a time zone, such as `2026-10-05T07:37:37Z`.
4. Set the eight colors for both light and dark themes. Use the color pickers for hex colors or type CSS colors directly. The previews show how the colors work together. Check the full interface in Thorium.
5. Add images and links using the presets described below. These sections are optional.
6. Add publications and their book files and covers, if needed.
7. Optionally select your profile folder in **Folder check** to see which referenced files are present or missing.
8. Select **Download manifest.json** or **Export manifest.json**. Save the downloaded file under that exact name in your profile folder, then [pack and verify it with the CLI](#sign-and-verify).

**Import manifest.json** opens an existing manifest. Signed manifests must declare `"contentHashAlgorithm": "sha256-v1"`. For an [older signed profile](#upgrade-an-existing-profile), open the original unsigned source manifest. Images, links, and publications appear in their original order. The editor preserves custom fields. Keep resource files alongside the manifest in the profile folder with the same relative paths.

### Images and links

Choose a preset, then select **Add image** or **Add link**. Open an entry to edit its path or URL, relation, media type, optional language, and optional plain or multilingual title. Use **Duplicate**, **Up**, **Down**, and **Remove** to manage entries. Changes preserve imported custom fields, including nested properties.

| Preset | Purpose |
| --- | --- |
| Logo | `images` entry with `rel: "logo"` and a default type of `image/svg+xml`. Change the media type if your logo uses another format. |
| Welcome image | `images` entry with `rel: "welcome-screen"` and a default type of `image/png`. |
| Additional image / asset | Other resources, including files referenced only by HTML or CSS that must be included when packing. |
| Welcome page | Local HTML link with `rel: "welcome-screen"` and `type: "text/html"`. Add separate entries by language. |
| Navigation page | Local HTML link with `rel: "screen"` and `type: "text/html"`. Set its navigation title and language. Follow the [profile screen requirements](#design-profile-screens). |
| Catalog | An absolute HTTP or HTTPS OPDS catalog URL with `rel: "catalog"`. |
| Self link | A link with `rel: "self"`, identifying the profile's location. |
| Additional link | Another link with an optional custom relation. |

Paths use forward slashes, for example `images/logo.svg` or `screen/help-en.html`. Logos, welcome images, and HTML pages must use paths relative to the profile folder. Absolute filesystem paths, paths escaping the folder, and references to `manifest.json` are rejected. The editor does not read or preview resource files and does not fetch URLs.

For catalogs, enable **Configure catalog authentication** to set `properties.authenticate`. The media type must be `application/opds-authentication+json`. Leave its URL empty to let Thorium discover authentication. Turning it off removes only `authenticate`, preserving other properties. Put the catalog Thorium should use for authentication first.

The JSON preview updates as you edit. Export reports missing metadata, invalid identifiers, duplicate or malformed language tags, invalid CSS colors, and resource field errors. Invalid entries open automatically and display their errors.

The editor exports an unsigned draft without `contentHashAlgorithm`, `contentHash`, or `signature`. The [CLI](#sign-and-verify) checks the referenced local files, computes the `sha256-v1` content hash, and signs the manifest when you pack it.

#### Logo variants

Add a **Logo** for each shape or resolution. For example, a profile can use a square logo in a compact space and a wide logo in a banner.

```json
{
  "images": [
    { "rel": "logo", "href": "images/square.png", "type": "image/png", "width": 256, "height": 256 },
    { "rel": "logo", "href": "images/wide.png", "type": "image/png", "width": 512, "height": 128 }
  ]
}
```

**Width in pixels** and **Height in pixels** are optional for each profile image. Enter positive whole numbers for the image's original dimensions. For SVGs, use values that match the artwork's aspect ratio. Clear either field to omit it from the manifest.

Thorium compares logos with both dimensions and chooses the aspect ratio closest to the available space. Among equally close matches it prefers SVG, then the smallest bitmap that needs no upscaling at the current display density. If every matching bitmap is too small, Thorium scales up the largest one. Manifest order breaks ties. If no logo has both dimensions or the available space cannot yet be measured, Thorium uses the first logo.

### Publications

Select **Add publication**, then enter its book title and book file path or URL. The title supports translations. The guided form also edits the identifier, author, language, publisher, publication and modification dates, and description. Enter multiple book languages separated by commas, for example `en, fr-CA`.

Use absolute URLs for remote publication links and covers. Thorium treats URLs beginning with `//` as HTTPS.

New book links start as open-access EPUB acquisition links. Change their media type for PDF or other formats. Add links and covers using local paths or remote URLs. Use the publication's **Duplicate**, **Up**, **Down**, and **Remove** controls to manage books independently of their links and covers.

Choose **Advanced JSON** to edit the complete OPDS publication object. This includes multiple contributors, collections, acquisition properties, and other metadata. Complex values that the guided form cannot edit remain intact. For example, an author array stays available in Advanced JSON while the guided author field is disabled. Simple contributor objects retain their extra properties when their displayed name changes.

The editors carry current edits across format switches. Invalid JSON blocks export, duplication, and switching to the guided form until corrected. Structures unsupported by the guided form, such as arrays of link relations, remain in Advanced JSON. Imported HTML descriptions are edited as text and never rendered.

### Folder check

Select the profile folder itself, with the same layout you will pass to the CLI. The browser supplies relative filenames. The editor does not read their contents, upload them, or change them. A checklist covers top-level images and links and each publication's images and links, matching the references collected by the packer. Duplicate normalized paths appear once with all their sources.

**Found** means the selected folder contained that exact relative filename. **Missing** means the file was absent. The editor flags case mismatches because other operating systems may treat the names as different files. Remote URLs and fragment references are counted without fetching them. Folder checks do not inspect HTML or CSS, so declare any files used only by those documents explicitly in the manifest.

Results update when you edit the manifest. The file list is a snapshot, so reselect the folder after changing files on disk. **Clear folder**, importing a manifest, and **New manifest** clear the selection. Folder checks are optional and missing files do not block downloading the manifest. The CLI performs the final filesystem and packaging checks, including checking that files are regular files and do not resolve outside the profile folder.

Changes remain in memory until you download the manifest. Download before closing the page. **New manifest** starts over with empty metadata, the current creation timestamp, and starter palettes.

## Design profile screens

A customization manifest can add Library navigation pages with `rel: "screen"` links. Thorium displays the links matching the application locale. When none match, it uses English and language-neutral links in manifest order.

### Navigation page requirements

- Use `text/html` (or omit the link type) and provide exactly one `<h1>`.
- Do not add a `<main>` landmark. Thorium supplies the page landmark and converts any nested `<main>` to `<section class="profile-content">`.
- Do not use scripts, frames, embedded objects, external stylesheets, `@import`, `@font-face`, `@keyframes`, or `@page`.
- Inline `<style>` rules must target `.custom-profile-screen` or a descendant. A `body[data-theme]` condition may precede that selector.
- Do not set application typography. Thorium enforces its Nunito font and standard heading and text sizes.
- Inline layout and color styles are allowed. Thorium sanitizes the markup before rendering it.
- Packaged images may use relative paths in `<img src>`, `<img srcset>`, `<picture><source srcset>`, and CSS `url(...)` in inline styles or `<style>` blocks. Paths resolve against the screen's manifest `href`. Leading `/` paths resolve from the package root.

HTML welcome pages linked with `rel: "welcome-screen"` use the same asset path resolution. For example, `../images/logo.svg` in `welcome-screen/welcome.html` loads `images/logo.svg` from the profile package. The optional `images` entry with `rel: "welcome-screen"` supplies a separate illustration beside the HTML, independent of any images inside the HTML. Declare local assets in the manifest so the profile CLI includes them when packing.

### Rendering and resource policy

Both kinds of pages use DOMPurify's HTML profile. Thorium mounts the sanitized DOM nodes directly and keeps them in the Library document so links participate in keyboard navigation. Use an `<img>` for packaged SVG illustrations. Inline SVG, MathML, scripts, frames, forms, and attributes that can activate Thorium controls are removed.

Automatic loads must use package paths or embedded image, audio, or video data URLs. Document-local fragments also work. Thorium drops remote image candidates and CSS declarations requesting remote assets. Use a normal `<a href="https://…">` for a website readers can choose to visit.

Thorium parses stylesheets with Chromium and renders only the accepted CSS rules. Use ordinary style rules and nonempty `@media` or `@supports` groups. Avoid nested style rules and global at-rules. Thorium clips positioned content to the page area so it cannot cover the Library toolbar or welcome controls.

Welcome pages can use ordinary selectors such as `h1` or `.card`. Thorium wraps each accepted stylesheet in [CSS `@scope`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@scope) rooted at the welcome content. If a sheet fails validation, the rest of the welcome remains available.

### Navigation page selector rules

Thorium checks every selector in every inline stylesheet, including each member of a comma-separated selector list and rules nested in grouping at-rules such as `@media` and `@supports`. If any selector is outside the profile screen, Thorium rejects the document.

Every selector must start with the exact `.custom-profile-screen` class. It may optionally be preceded by one `body[data-theme]` condition, either without a value or with an exact value such as `body[data-theme="dark"]`. Conditions may be added to the profile root, and descendant or child combinators may then select content inside it.

**Allowed selectors**

```css
.custom-profile-screen { color: var(--color-primary); }
.custom-profile-screen.compact:hover { background: white; }
.custom-profile-screen .card + .card { margin-block-start: 1rem; }
.custom-profile-screen > section .card { display: grid; }
body[data-theme="dark"] .custom-profile-screen .card { background: black; }
```

Selectors are rejected when they use another ancestor, merely contain or resemble the scope class, or use a sibling or column combinator directly after the profile root. A sibling combinator between descendants is allowed because its target remains inside the profile screen.

**Rejected selectors**

```css
body .custom-profile-screen { color: red; }
body[data-other] .custom-profile-screen { color: red; }
:is(.custom-profile-screen, body) { color: red; }
.custom-profile-screen-other { color: red; }
.custom-profile-screen + .thorium-content { display: none; }
.custom-profile-screen, body { color: red; }
```

Global or resource-loading at-rules such as `@import`, `@font-face`, `@keyframes`, and `@page` are unsupported. Rules discarded by Chromium during parsing are never copied from the original stylesheet. A parser error rejects the navigation page.

#### Selector validation algorithm

The browser first parses the stylesheet into CSSOM rules and gives Thorium a `selectorText` for each retained style rule. Thorium then parses every selector list with [`css-selector-parser`](https://github.com/mdevils/css-selector-parser) in strict Selectors Level 4 mode. Thorium checks the resulting abstract syntax tree (AST) directly.

1. An optional ancestor must be exactly `body[data-theme]` or `body[data-theme="value"]`, without a namespace, another compound condition, a case-sensitivity modifier, or an operator other than `=`. It must be connected to the profile root by descendant whitespace.
2. The first item in the profile-root compound must be the exact `custom-profile-screen` class. Because the parser decodes CSS identifiers, a valid escaped spelling such as `.custom-profile-\73 creen` is also accepted, while lookalikes remain rejected.
3. With no following compound, the selector targets the profile root and is safe.
4. When another compound follows the root, its first combinator must be descendant whitespace or child (`>`). A sibling (`+` or `~`) or column (`||`) combinator at this position is rejected because it can target content outside the root.
5. Later combinators cannot escape the subtree after the selector has entered it, so they do not affect the containment decision. For example, `.custom-profile-screen .card + .card` is safe, while `.custom-profile-screen + .card` is not.

An empty selector list, a parser exception, an unsafe selector in a list, an unknown CSS rule shape, or an unsupported global at-rule causes validation to fail closed. The library provides the AST. Thorium enforces containment in `selectorCssParser.ts`.

Thorium addresses each screen with an internal `/profile/:screenId` route. The identifier is derived from the manifest `href`. A route can only load the localized `rel: "screen"` resource it resolves to in the active manifest.

## Sign and verify

Use the [quick start commands](#3-pack-and-verify-the-profile) with a matching EC P-521 (`secp521r1`) key pair in PEM format. The CLI requires explicit key paths. Run `node scripts/thorium-profile.cjs --help` for all options.

Only files referenced by the manifest's images, links, and publication images or links are packaged. Declare assets used only by HTML or CSS in the manifest as well. Remote URLs are preserved without downloading them. See [profile screens](#design-profile-screens) for HTML and CSS requirements.

To enable automatic updates when packing separately, pass the full download URL to `--self-url`. Use HTTP or HTTPS without credentials or a fragment. This option and [folder deployment](#deploy-both-formats-from-a-folder) replace existing `rel: "self"` links with one signed link and leave the source `manifest.json` unchanged.

```bash
node scripts/thorium-profile.cjs pack --input ./books --output ./books.thorium \
  --self-url https://profiles.example.org/customer/acme/profile/books/download \
  --private-key ./keys/private.pem --public-key ./keys/public.pem
node scripts/thorium-profile.cjs verify --input ./books.thorium --public-key ./keys/public.pem
```

Start with an unsigned `manifest.json` and your local resources. By default, `pack` generates `contentHashAlgorithm`, `contentHash`, and `signature`. The signature covers the algorithm identifier and the digest. The default [content hash format](#format-compatibility) is `sha256-v1`.

The output filename must end in `.thorium` and its parent directory must exist. The CLI verifies a temporary archive before writing the destination and never overwrites an existing file. Both commands return exit code 0 on success. Errors go to stderr with exit code 1.

Add `--print-timestamp` to `verify` to print only the verified manifest's `modified` timestamp, or `created` if `modified` is absent.

### Package for Thorium v3.5.1

For older clients, build a second archive from the same source with the same keys and update URL. Verify the pair using the current archive as the primary input.

```bash
node scripts/thorium-profile.cjs pack --legacy --input ./books --output ./books.legacy.thorium \
  --self-url https://profiles.example.org/customer/acme/profile/books/download \
  --private-key ./keys/private.pem --public-key ./keys/public.pem
node scripts/thorium-profile.cjs verify --input ./books.thorium \
  --legacy-input ./books.legacy.thorium --public-key ./keys/public.pem
```

The legacy CRC32 format provides weaker resource integrity. Current Thorium and the CLI's primary `verify --input` argument reject it. Omit `--legacy` for current readers.

### Upgrade an existing profile

Thorium and the CLI reject signed profiles with a missing or unknown `contentHashAlgorithm`. This includes older SHA-256 packages without the identifier and CRC-based packages. Adding the field by hand invalidates the existing signature.

Rebuild the CLI, then pack and verify a new archive from the original trusted source files using your signing keys. Keep the profile identifier and manifest schema version. For an update, set `modified` to a later ISO 8601 timestamp so Thorium selects the new package. Update any readers that require the old CRC-based format.

## Host profiles on Cloudflare

The Worker serves the latest signed profile at `GET /customer/<customer-id>/profile/<name>/download`. The same URL works for installation and automatic updates. Publishing a new release requires no Worker deployment.

**Downloads are public.** Customer and profile names provide no access control. Keep the R2 bucket private. The Worker exposes only `GET` and `HEAD` on the download route. A separate Node.js publisher verifies signed archives and writes to the bucket.

The [EDRLab Thorium University Press development profile](https://profile.thoriumreader.com/customer/edrlab/profile/thorium-university-dev/download) is a live example. Browsers receive the current archive.

### Deploy the Worker

The [Wrangler configuration](../projects/customization-profile-server/wrangler.json) binds the Worker `thorium-profile` to the private bucket `thorium-profile` as `PROFILES`. If using a different bucket, edit `bucket_name` there and use the same name when creating it. Both the Worker and publisher read this configuration.

```sh
npm --prefix projects/customization-profile-server run wrangler -- login
npm --prefix projects/customization-profile-server run wrangler -- r2 bucket create thorium-profile
npm run deploy:cloudflare
```

Create the bucket only once. Configure an HTTPS route or custom domain for the Worker. This configuration disables `workers.dev` and preview URLs. The Worker uses the [R2 binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/r2/) directly and needs no S3 credentials or signing keys.

For an existing deployment, sign in with `npm --prefix projects/customization-profile-server run wrangler -- login` if needed. Confirm the account with `npm --prefix projects/customization-profile-server run wrangler -- whoami`. The publisher uses this session and a temporary remote R2 binding to `PROFILES`. Your account needs access to Worker preview sessions and the bucket.

### Deploy both formats from a folder

Use `npm run deploy:customization-profile` with [`--local`](#4-deploy-locally-and-check-the-download) or [`--remote`](#5-deploy-to-cloudflare). The command builds the CLI, signs the current SHA-256 and legacy CRC32 archives, verifies them together and publishes both in one release. It removes the temporary archives after the run. Only changes to the Worker itself require `npm run deploy:cloudflare`.

Choose a customer ID (`--customer`) and a profile name (`--profile`). Each is 1–63 lowercase ASCII letters or digits, optionally separated by single hyphens, underscores or periods.

Folder deployment appends `/customer/<customer-id>/profile/<name>/download` to `--base-url` and sets that URL as the only `self` link in both signed manifests. The source folder stays unchanged. The base URL defaults to `http://127.0.0.1:8787` with `--local` and is required with `--remote`. Use HTTP or HTTPS without credentials, a query or a fragment. A path prefix is preserved, so configure your proxy to strip it before forwarding requests to the Worker.

Keep the same manifest identifier for updates. The release tag is the signed `modified` timestamp, falling back to `created`, in positive Unix seconds rounded down. Future timestamps and releases at or before the published second are rejected. To roll back, re-sign the earlier content with a newer `modified` timestamp.

### Publish prebuilt archives

To upload the exact files you verified, use `npm run publish:customization-profile` with either `--local` or `--remote`. The publisher snapshots the archives and verifies them with the public key before upload. Set the [update URL when packing](#sign-and-verify).

Choose one publication command per release. For Thorium 3.6 and later, you can publish just the current archive.

```sh
npm run publish:customization-profile -- --remote --customer acme --profile books \
  --input ./books.thorium --public-key ./keys/public.pem
```

### Support Thorium versions before 3.6

Folder deployment includes legacy support automatically. For prebuilt archives, [pack the companion with `--legacy`](#package-for-thorium-v351) and publish both together. Verification requires a matching identifier, timestamp at full precision, `self` URL and signing key. Both archives can omit `self` if updates are disabled.

```sh
npm run publish:customization-profile -- --remote --customer acme --profile books \
  --input ./books.thorium --legacy-input ./books.legacy.thorium --public-key ./keys/public.pem
```

The `EDRLab.ThoriumReader/<version>` product token in the User-Agent selects the format. Versions before 3.6 receive the corresponding legacy CRC32 archive. A release without that companion returns 404 for these clients, even if an older companion exists. Thorium 3.6 prereleases, newer clients and unrecognized agents receive the current SHA-256 archive.

### Release consistency and caching

For each profile the publisher writes immutable archive objects, then updates a small JSON document. Example R2 keys for a paired release are shown below.

```text
acme/books/1738555506-<sha256>.thorium
acme/books/1738555506-legacy-<sha256>.thorium
acme/books/latest.json
```

`latest.json` contains `timestamp`, `current` and optionally `legacy`. The latter two are SHA-256 digests of the complete archives. A [conditional write](https://developers.cloudflare.com/r2/api/s3/conditional-operations/) publishes the release only if the previous pointer is unchanged. If a race occurs, check the winning timestamp before retrying. An interrupted upload may leave unreferenced objects. Retries verify existing bytes before reuse. Keep the pointer and all objects it references when managing retention.

The Worker checks the selected object's R2 checksum and streams it directly. `HEAD` and matching validators use object metadata only for the archive. Missing profiles return 404, unsupported methods return 405 and inconsistent storage returns 502.

The current and legacy ETags are `"1738555506"` and `"1738555506-legacy"` in this example. `If-None-Match` takes precedence over an exact quoted `If-Not-Modified`. Legacy clients may also send their unquoted ISO timestamp in `If-None-Match`. Both formats share a date, so date-only validators cannot distinguish them. The Worker omits `Last-Modified` and `Vary: User-Agent` and sends `Cache-Control: public, no-cache`. Preserve revalidation, the User-Agent and conditional headers in any additional caching rules.

## Test profile updates with curl

Run [test-update.sh](../projects/customization-profile-server/test-update.sh) from the repository root with Bash and curl. The default mode checks both formats of an existing profile on `https://profile.thoriumreader.com` without publishing. Specify the full customer ID and profile name.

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

`--env dev` and `--env prod` select the signing key pair under `resources/customization-profile-keys/`. The profile name is used verbatim. For a production release, supply both the production name and `--env prod`.

Both update modes check that each ETag returns 304 before publication, the old ETag returns 200 after publication, and the new ETag returns 304. The expected ETag is the signed `modified` timestamp in Unix seconds, with a `-legacy` suffix for Thorium 3.5.1.

### Run locally with prebuilt archives

To try the tracked development fixtures without a Cloudflare account, publish the pair locally once, then start Wrangler.

```sh
npm run publish:customization-profile -- --local --customer edrlab --profile francis \
  --input test/customization/profile/francis.thorium \
  --legacy-input test/customization/profile/francis.legacy.thorium \
  --public-key resources/customization-profile-keys/dev/public.pem
npm run start:customization-profile-server
```

In a second terminal, check the response headers for both formats and revalidate the current release.

```sh
curl -I http://127.0.0.1:8787/customer/edrlab/profile/francis/download
curl -I -A 'EDRLab.ThoriumReader/3.5.1' http://127.0.0.1:8787/customer/edrlab/profile/francis/download
curl -I -H 'If-None-Match: "1764332280"' http://127.0.0.1:8787/customer/edrlab/profile/francis/download
```

Expect `200` with `ETag: "1764332280"`, `200` with `ETag: "1764332280-legacy"` and `304` respectively. The publisher and Wrangler share `projects/customization-profile-server/.wrangler/state/v3`. Restarting Wrangler preserves the objects. Use a fresh profile name to repeat the example with the same timestamp.

## How Thorium installs and updates profiles

For initial installation, `thorium://customization-profile/example.org/books.thorium` downloads `https://example.org/books.thorium?thoriumdesktop=3.6.0-beta.1` when running Thorium 3.6.0-beta.1. Thorium sends its URL-encoded version in `thoriumdesktop` on the initial GET for both imports and updates. The signed `self` link stays unchanged. The hosting Worker ignores this parameter and selects the archive format from the User-Agent.

Remote imports require HTTPS. Both imports and updates reject embedded credentials and HTTPS-to-HTTP redirects. Their download endpoints must work without OPDS authentication or session cookies.

To offer automatic updates, include an HTTP(S) link with `rel: "self"` in the installed manifest and publish the signed archive at that URL. Thorium checks the active profile at startup and on activation, at most once every ten minutes per profile. Thorium verifies the archive before replacing the installed file and requires the same identifier and a strictly later timestamp.

### Conditional requests

To avoid transferring unchanged archives, serve the file directly at the self URL with an `ETag` that changes whenever the file changes. If an entity tag is unavailable, supply a `Last-Modified` date no later than the response's `Date`. Return HTTP 304 for an unchanged conditional request and HTTP 200 with the complete signed file otherwise. The manifest timestamp still determines which version Thorium installs.

Thorium keeps the validator for the current installation during this session after verifying an identical archive or installing an update. Later requests to the same URL can use `If-None-Match` or `If-Modified-Since`. Thorium drops these headers on redirects and skips validator reuse when `Vary` specifies anything other than `Accept-Encoding`, including `Accept-Language` or `*`.

### Manual checks and retries

In **Settings → Profiles**, choose **Check for updates** to check any installed profile with an update URL immediately, even if another profile is active. The check leaves the selected profile unchanged. The result and last check time appear in the same row. If a check is already running, Thorium shares that request.

After a temporary network failure, Thorium schedules one retry in ten minutes for the active profile. Switching away, replacing the profile or removing it cancels that retry. You can also choose **Try again**. Thorium keeps the installed profile if verification fails or the provider offers an older or conflicting version.

### What changes in open windows

An update to the active profile refreshes the library and open reader windows in place. Readers keep their settings and reading positions. A custom screen stays open if its link is still available for the current language. Otherwise, Thorium returns to Home. An open welcome screen refreshes too. A closed welcome screen stays closed until the next activation or startup, subject to the reader's welcome preference. The update does not trigger a catalog login.

Keep using relative paths for bundled resources. Thorium adds the verified content revision to internal resource URLs, so you can reuse filenames across releases. Old internal URLs expire when the content changes. Books already imported into the library are unaffected.

Keep the same work identifier, media type and relative path for an unchanged book. Thorium compares the verified file digest with the one recorded at import, so replacing the book at the same path makes the new edition available. For older imports without a digest, Thorium can only match the stored identifiers and path. An open book dialog refreshes if the same work remains in the same position with a unique identifier. Otherwise it closes.

### Manual imports

Manual imports also keep the newest version. Importing an older copy or an identical copy activates the installed profile. If the timestamp is the same but the manifest or resources differ, Thorium reports a conflict and leaves the installed profile unchanged. Advance `modified` before signing any changed content.

### Replace an installed file externally

If you manage profiles outside Thorium, write the complete signed archive to a temporary file ending in `.part` inside `custom-profiles`. Close it and rename it to the final `.thorium` name in the same directory. Use a regular directory and regular files. Thorium skips symbolic links and Windows directory junctions.

Thorium watches for changes and checks the directory every 30 seconds to recover missed events. When an installed archive becomes invalid during a copy, Thorium rechecks it after one, three and seven seconds. During that time, Thorium keeps the previous selection and blocks reads from the changed archive. If the file remains invalid, Thorium falls back to the default profile when the affected profile was active. Repairing the file makes it available for selection again.

## Format compatibility

Every current signed manifest must declare `"contentHashAlgorithm": "sha256-v1"`. This identifier specifies the entire resource hashing procedure below. The top-level `version` describes the manifest schema and `signature.algorithm` identifies the signature scheme. Current Thorium and the CLI's primary verification input require this identifier. [Repack older profiles](#upgrade-an-existing-profile) even if they already use SHA-256.

For [paired publication](#support-thorium-versions-before-36), `verify --legacy-input <legacy.thorium>` additionally checks a signed CRC32 companion against the verified current archive. The companion must omit `contentHashAlgorithm` and use the legacy SHA-1 digest of the resource CRC32 values in ZIP order.

By default the CLI sets `contentHashAlgorithm` and `contentHash` before signing. It signs the UTF-8 bytes of `JSON.stringify(manifest)` with only the top-level `signature` omitted, using ECDSA P-521 with SHA-256. Preserve JSON property order when verifying. The `signature` object contains the public PEM, hex signature, and `ECKeyValue` identifier.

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

## Developer checks

### CLI and editor

The [build and check commands](#1-build-and-check-the-cli) generate the Git-ignored `scripts/thorium-profile.cjs` and type-check the CLI. The [CLI tests](#2-test-the-tools) cover standalone execution, archive integrity and rejection of legacy signatures as primary inputs. See the [editor README](../projects/customization-profile-editor/README.md#build-and-check) for editor builds and browser tests.

`build.mjs` emits one esbuild CommonJS bundle, rejecting external npm dependencies and Thorium runtime imports. Use `#profile-cli/*` internally and `readium-desktop/*` for the shared manifest schema, types, and Node.js profile archive verifier. Relative source imports are prohibited.

Keys live under [resources/customization-profile-keys](../resources/customization-profile-keys/). The development pair is public test data. Git tracks `prod/public.pem` and ignores `prod/private.pem`. Docker excludes private PEMs. The app build embeds only the selected public key and excludes the key directory from copied assets.

### Worker

Run `npm run test:customization-profile-server` and `npm run deploy:cloudflare -- --dry-run` from the repository root.

Tests run the Worker in workerd with [Miniflare's local R2 storage](https://developers.cloudflare.com/r2/local-development/). Each test process gets an isolated bucket. The tests cover signed profile pairs, conditional downloads, invalid archives, interrupted uploads and concurrent releases. Tests mock the remote Wrangler connection and never contact the live bucket. The dry run bundles the Worker without publishing it.

### Test self-updates in Electron

The [Playwright suite](../test/customization/e2e/README.md) builds a signed profile for each scenario and runs the desktop app against a local publisher. From a development checkout with Node.js 24 or newer and dependencies installed, run `npm run build` and then `npm run test:profile-e2e`. One test waits for the full ten-minute automatic retry.
