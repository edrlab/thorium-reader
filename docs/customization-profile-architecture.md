# Thorium Desktop customization profiles

## Executive summary

A customization profile is a `.thorium` ZIP archive that lets a publisher or library distribute branding, localized pages, catalogs and books without maintaining a fork of Thorium. Desktop can keep several profiles installed. One identifier selects the presentation for the Library and all open Reader windows. An empty identifier selects standard Thorium.

**Installation, activation and refresh have different effects.** Installation makes a verified archive available. Activation selects a profile and can show a welcome page, start catalog authentication and check for updates. Replacing the active revision refreshes open windows in place. It preserves reading preferences, positions and books already imported into the library.

The Electron main process verifies packages, owns the installed files and checks asset reads against its verification results. The renderers receive display data and request operations through Electron inter-process communication (IPC). A publisher can distribute files offline or provide a download URL. The repository's Cloudflare service is optional.

This guide describes the source in this checkout, [Desktop `3.6.0-beta.1`](../package.json), and manifest schema version `1`. It identifies inferred rationale, recommendations and open questions separately. For procedures, see the [offline editor](customization-profile-editor.md), [packaging and verification guide](customization-profile-cli.md), [screen requirements](customization-profile-screens.md) and [hosting guide](../projects/customization-profile-server/README.md).

**Jump to** [Components](#3-technical-architecture) · [Execution flow](#4-execution-flow) · [Data ownership](#5-data-architecture) · [Contracts](#6-interface-contracts) · [Troubleshooting](#troubleshooting-by-symptom) · [Tests and extension points](#10-traceability) · [Consistency review](#architecture-consistency-review)

## 1. Feature overview

The [3.3 release notes](../changelogs/CHANGELOG-v3.3.0.md) describe the goal of declarative customization. A provider can change what readers see and which resources they can discover while using the standard application release.

| Actor | Preconditions and action | Expected outcome |
| --- | --- | --- |
| Profile author | Prepare a manifest and referenced resources. Use the optional editor or edit JSON directly. | A reusable source folder with a stable identifier and dated content. |
| Signer and distributor | Use a key pair trusted by the target build. Distribute the file or host it at an accessible URL. | Readers can verify the package independently of delivery. A signed `self` link enables later checks. |
| Reader | Open a package, follow an installation link or choose an installed profile in **Settings → Profiles**. | The selected branding and Library content become available. The reader can switch back to standard Thorium or delete a profile. |
| Desktop administrator or support engineer | Have access to the user's managed directory or diagnostic logs. | Deploy complete archives, diagnose a rejected release or restore a usable copy. |

Installation needs access to a regular, writable profile directory. Local presentation can work offline. Remote catalogs, remote book acquisition and network updates depend on their respective providers.

**Scope limits.** The profile describes application presentation and discovery. It grants no catalog account, book entitlement or DRM license. It supplies no executable plug-in API, independent user library, synchronization between devices or per-book reading configuration. A profile's OPDS publications are offers until the reader imports them. OPDS means Open Publication Distribution System.

## 2. Functional architecture

### Reader journey

The diagram follows one reader-initiated operation. An administrator placing a file in the managed folder makes it available without requesting a switch.

```mermaid
flowchart TD
    Start{"Reader action"}
    Start -->|Open a package| Accept{"Valid for this reader?"}
    Accept -->|No| Keep["Report failure and keep selection"]
    Accept -->|Yes| Compare{"Compare with installed edition"}
    Compare -->|New profile or later edition| Install["Install edition"]
    Compare -->|Older or identical| Use["Use installed edition"]
    Compare -->|Same time, different content| Keep
    Install --> Activate["Select profile"]
    Use --> Activate
    Start -->|Choose installed profile| Activate
    Activate --> Present["Apply branding and Library content"]
    Present --> Effects["Evaluate welcome, catalog login and update eligibility"]
    Start -->|Check for updates| Update{"Verified later edition of same profile?"}
    Update -->|No| Result["Keep installed edition and show result"]
    Update -->|Yes| Replace["Replace edition and keep selection"]
    Replace --> Active{"Currently selected?"}
    Active -->|Yes| Refresh["Refresh open windows in place"]
    Active -->|No| Ready["Use new content on next selection"]
    Start -->|Choose standard Thorium| Default["Restore default presentation"]
```

### What a profile controls

| Function | Inputs and decision | Visible result |
| --- | --- | --- |
| Branding | Light and dark palettes, optional logo variants and available space | Both window types use the colors. Library navigation and Settings choose logos independently. |
| Welcome | Selected profile, language, release time and dismissal history | First use or a different acknowledged release can show a welcome. A permanent opt-out survives later releases. |
| Navigation | Localized HTML pages and catalog links | Extra Library destinations appear alongside the standard ones. A removed or no longer localized page returns the reader to Home. |
| Catalog access | First catalog and optional authentication link | Activation can initiate the existing OPDS login flow. Other valid catalogs remain navigable. A login failure leaves the profile selected. |
| Featured books | Publication metadata, covers and acquisition links | Home adds a section of book cards. Selecting a book uses the usual details and import flow. |
| Maintenance | Installed copies, release dates, content identity and optional update address | A reader can check an inactive profile without selecting it. Removing the active profile restores standard Thorium. |

**Example.** The [Thorium University Press source manifest](../test/customization/profile/thorium_university_press/manifest.json) offers English and French FAQ and Help pages, a welcome illustration, a catalog and two bundled EPUBs. Locale `fr` selects the two French pages. A locale such as `fr-CA` has no exact match and falls back to English. Importing *Moby-Dick* creates a library book that survives profile removal. The source has no `self` link, so a package built from it without an injected update address has no update button.

## 3. Technical architecture

### System context

The editor, command-line tool (CLI) and publisher run outside Desktop. The context view shows distribution of a prebuilt archive. The author saves the editor's output beside the source files and runs the CLI. The publisher's folder mode invokes the CLI itself. Any host satisfying the transfer contract can replace the Worker. Neither the editor nor the running Desktop app needs a private signing key.

```mermaid
flowchart TB
    Author["Author and signer"]
    subgraph Tools["Standalone tools"]
        Editor["Offline browser editor"]
        CLI["Node.js CLI<br/>Pack and verify"]
        Publisher["Optional Node.js publisher"]
    end
    Host["Profile host<br/>Optional Worker and R2"]
    App["Thorium Desktop"]
    Author --> Editor
    Author -->|Resources and key paths| CLI
    Editor -->|Unsigned manifest| CLI
    CLI -->|Signed archive| Publisher
    Publisher -->|Publish release| Host
    CLI -->|File distribution| User["Reader"]
    User -->|Open file or installation link| App
    App -->|Download or check for updates| Host
    App -->|Browse or sign in| Catalog["OPDS provider"]
```

### Desktop component view

Electron separates the Node.js main process from the Library and Reader renderers. This C4-style view groups components by runtime. Arrows name the caller's request or the state sent to another component.

```mermaid
flowchart TB
    subgraph Desktop["Thorium Desktop"]
        subgraph UI["Separate Electron renderer processes"]
            Library["Library<br/>Settings, pages and book cards"]
            Reader["Reader windows<br/>Apply theme"]
        end
        subgraph Main["Electron main process"]
            Saga["Redux sagas<br/>Select, install and update"]
            IO["Transfer and provisioning<br/>Verify ZIP and build views"]
            Assets["Protocol handler<br/>Serve verified entries"]
            OPDS["OPDS and publication services<br/>Authenticate and import"]
        end
        Files[("Local archives and saved state")]
    end
    Library -->|IPC requests| Saga
    Saga -->|IPC state and status| Library
    Saga -->|IPC state| Reader
    Saga -->|Acquire or scan| IO
    IO -->|HTTP GET| Host["Profile host"]
    IO -->|Read and stage| Files
    Saga -->|Promote archives and save state| Files
    Library -->|Internal asset URL| Assets
    Assets -->|Verified read| IO
    Saga -->|Catalog login| OPDS
    Library -->|Import request| OPDS
    OPDS -->|Extract bundled book| IO
    OPDS -->|HTTP requests| Catalog["OPDS provider or book host"]
```

| Boundary | Implementation and responsibility |
| --- | --- |
| Authoring | [Editor](../projects/customization-profile-editor/src/editor.ts) uses a generated Ajv validator in a single offline HTML file. The folder check compares filenames only. Export strips signature and hash fields. |
| Packaging | [CLI](../projects/customization-profile-cli/src/profile.ts) uses Node.js crypto, yazl and the [shared yauzl verifier](../src/common/readium/customization/profileArchive.ts). It verifies a temporary ZIP before creating an exclusive output file. |
| Desktop orchestration | [Main customization sagas](../src/main/redux/sagas/customization.ts) coordinate Redux state, asynchronous I/O, cancellation and ownership. [Event sagas](../src/main/redux/sagas/event.ts) bridge operating system and filesystem events. |
| Trust and storage | [Transfer](../src/main/customization/transfer.ts) stages bytes. [Provisioning](../src/main/customization/provisioning.ts) verifies, selects, projects data and keeps evidence for later reads. The [streamer](../src/main/streamer/streamerNoHttp.ts) handles the internal protocol. |
| Presentation | The [Library saga](../src/renderer/library/redux/sagas/customization.ts) owns activation effects. React components consume Redux views. Both renderers run [`watchProfileTheme`](../src/renderer/common/customization/profileTheme.ts). Publication and PDF webviews do not implement profile UI. |
| Integrations | [Catalog authentication](../src/main/redux/sagas/opdsAuthentication.ts) and [publication import](../src/main/redux/sagas/api/publication/import/importFromLink.ts) reuse the application's OPDS, HTTP and storage services. |

Desktop uses TypeScript, Webpack, Redux Saga and Electron IPC. Each renderer has its own store. Shared types and actions live in `src/common`, DOM-specific code in `src/renderer/common`. The standalone esbuild projects enforce separate dependencies. See the [runtime boundaries](../.agents/skills/boundaries/SKILL.md) before moving code between bundles.

## 4. Execution flow

### Startup and entry points

1. [`rootSaga`](../src/main/redux/sagas/index.ts) runs `sagaCustomizationProfileProvisioning` alongside application and keyboard initialization. Before opening the Library it rebuilds the installed list from disk, retires superseded copies and clears a saved selection that has no winner. An unreadable or persistently changing directory at startup yields an empty list.
2. Main starts the customization sagas and subscribes `watchProfileImports` before requesting a Library window. The [Library snapshot](../src/main/redux/sagas/win/library.ts) samples customization after catalog loading. A [Reader snapshot](../src/main/redux/sagas/win/reader.ts) samples it immediately before sending, omitting update status.
3. On Library hydration, an active profile with an idle lock causes `requestActivation(id, true)` and local activation effects. Main treats this as an update signal. Replaying a saved selection here could undo a newer selection in main. A reload during `ACTIVATING` completes the matching handoff or releases the obsolete lock.
4. After the current Library's `initSuccess` and the initial return to `IDLE`, `watchProfileImports` drains queued file and URL requests. Reopening or unregistering the Library resets the handshake. The folder watcher starts after Library open.

| Trigger | Path to the feature |
| --- | --- |
| OS file open or Desktop positional path | [`lockInstance`](../src/main/cli/lock.ts) and the [default Desktop command](../src/main/cli/index.ts) feed the file channel. [`event.ts`](../src/main/redux/sagas/event.ts) recognizes `.thorium` case-insensitively and queues the path. |
| Installation link | [`setOpenUrl`](../src/main/cli/url.ts) routes `thorium://customization-profile/example.org/books.thorium` to the Thorium URL channel. The event saga replaces the prefix with `https://`. A bare HTTPS argument goes through the general URL flow. |
| Library drop | [`App.onDrop`](../src/renderer/library/components/App.tsx) dispatches `acquire` directly. If no supported publications were dropped, it inspects only the first file and compares `.thorium` case-sensitively. |
| Settings | [`ProfilesSettings.tsx`](../src/renderer/library/components/settings/ProfilesSettings.tsx) requests activation, an immediate check or confirmed deletion. Selection controls are disabled during an import lock. |
| External changes | [Chokidar watcher](../src/main/customization/watcher.ts) and [event channel](../src/main/redux/sagas/getEventChannel.ts) drive per-file verification or a directory scan. |

### Import and activation

[`acquireProvisionsActivates` and `installProfile`](../src/main/redux/sagas/customization.ts) implement the following steps.

1. The first import to claim `IDLE` takes a unique lock token. Concurrent imports can still install independently. Only the owner can initiate activation as part of that import.
2. `transferProfile` opens an exclusive `<uuid>.part` in `custom-profiles`, streams a local file or download, rejects empty data, closes the file and renames it to `<nanoid>_import.part`. Updates use `_update.part`. Neither name is discoverable as a profile.
3. `customizationPackageProvisioning` verifies the staged archive, builds the presentation and pins the resource digests. Main rechecks the owner, deletions, current installation and filesystem revisions before deciding whether to promote the file.
4. For a winning candidate, main renames it synchronously over the current filename or to a generated `.thorium` name. It refreshes the filesystem stamp, publishes the selected list and starts reconciliation independently. If the stamp cannot be confirmed after rename, reconciliation determines the actual installation. There is no multi-file transaction.
5. The owner sends `ACTIVATING` and the selected ID. The Library executes `profileActivatingAction` and releases the matching token in `finally`. Login and update work can continue after that release. A failed transfer or verification leaves the previous installation in place. Cleanup waits for outstanding work to settle before discarding staging files.

The state machine describes the **manual import lock**. Settings activation and background updates use separate paths.

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> COPY : Local import claims lock
    IDLE --> DOWNLOAD : Remote import claims lock
    COPY --> PROVISIONING : File staged
    DOWNLOAD --> PROVISIONING : File staged
    COPY --> IDLE : Copy fails or times out
    DOWNLOAD --> IDLE : Download fails or times out
    PROVISIONING --> ACTIVATING : New or retained winner
    PROVISIONING --> IDLE : Failure, conflict or cancellation
    ACTIVATING --> IDLE : Matching release or selected file disappears
```

An explicit Settings request uses `startup = false`. Main rechecks the lock and rejects a missing or deleting profile. Selecting `""` removes the overrides and closes the welcome. A stale release cannot clear a later import's lock.

### Which edition wins?

[`compareProfileVersion`](../src/main/customization/provisioning.ts) compares the release timestamp for one identifier, then verified content on a tie. The import column assumes ownership of the activation lock. An update must first pass signature and identifier checks.

| Candidate | Manual import | Self-update |
| --- | --- | --- |
| First edition of an ID | Install and activate | Requires an existing installation |
| Later timestamp | Replace and activate | Replace in place, keep selection |
| Earlier timestamp | Inform reader and activate installed edition | Keep installed edition, report `older` |
| Same time and content, including a fresh signature | Activate installed edition | Report `unchanged` |
| Same time, different content | Report conflict and leave selection alone | Report `conflict` and keep installed file |

A directory scan compares **files currently present**. `selectProfileVersion` keeps one winner per ID. Known filenames take priority on ties, followed by deterministic filename order. Cold starts use filename order alone. `retireSuperseded` checks file freshness before deleting verified older or identical copies or renaming an equal-time conflict to a random `.conflict` file. Invalid archives remain on disk. The list is sorted by ID.

### Self-update sequence

`watchProfileUpdates` listens for activation, startup, manual checks and changes to status or installed profiles. The sequence shows an eligible check with no other request in flight. `Library` receives status for every checked profile. Reader windows receive the new list only when provisioning changes.

```mermaid
sequenceDiagram
    participant L as Library
    participant M as Main update saga
    participant T as Transfer
    participant H as Profile host
    participant V as Provisioning
    participant R as Reader windows
    L->>M: checkUpdate(id, revision)
    M->>M: Check eligibility and reserve requestId
    M-->>L: checking
    M->>T: transferProfile(selfLinkUrl, validators)
    T->>H: GET without OPDS session
    alt Direct conditional response
        H-->>T: 304 after direct conditional GET
        T-->>M: unchanged
    else Complete response
        H-->>T: 200 and archive bytes
        T-->>M: Staged file ready
        M->>V: Verify with required signature
        V-->>M: Candidate or error
        alt Same ID, newer release and still current
            M->>M: Rename, refresh stamp and publish list
            M-->>L: provisioning
            M-->>R: provisioning
        else Invalid, older, identical or conflicting
            M->>M: Retain installed file and discard staging
        end
    else Transfer fails
        T-->>M: Failure or timeout
        M->>M: Evaluate one delayed retry
    end
    alt Request still owns installation
        M-->>L: completed with outcome and check time
    else Installation superseded
        M-->>L: Clear obsolete status by requestId
    end
```

- **Eligibility.** `canCheckProfileUpdate` requires a provisioned ID, revision, finite version and usable first `self` URL. Startup and activation target the active installation. There is no periodic network poll. Activation checks have a ten-minute cooldown after completion. Manual checks bypass it and can target inactive profiles.
- **Concurrency.** `updateProfile` reserves a request before dispatching `checking`. Repeated triggers for the same installation produce no second transfer. Different profiles can proceed concurrently. Changing selection can leave an in-flight check running, but it cannot select the updated profile. Replacement, deletion or a stale revision can invalidate the result.
- **Retry.** An interrupted network transfer, network error, HTTP 408, 429 or 5xx, or transfer timeout can schedule one retry in ten minutes if the profile is active at completion. Local verification timeout, invalid data and permanent errors do not schedule it. A manual check, switch away, replacement, deletion or shutdown cancels the pending retry. The coordinator races shutdown and aborts unfinished checks.
- **Refresh.** Publishing the replacement updates windows without dispatching activation. An open welcome can reload. A closed welcome stays closed. Changed catalog endpoints can cancel an obsolete login. A new login requires an activation trigger.

### Directory reconciliation and removal

`watchProfileChanges` watches immediate children with write stabilization, atomic event handling and no symlink following. Main requires a regular managed directory and regular archive files. Symbolic links and Windows directory junctions are excluded. `fileProvisionning` handles consecutive file events. An unlink, a gap in the one-event sliding buffer, watcher readiness or a periodic check can cause a full scan. The timer checks every 30 seconds and skips redundant scans. Replacing the directory restarts the subscription. Watcher failure causes a restart after 30 seconds.

`scanProfiles` tries up to three times to obtain stable membership and file revisions. During live reconciliation a failed scan preserves the current list. A changed Redux list during scanning forces reconsideration. Unchanged verified entries and conclusive failures are reusable. For a previously installed file that now fails verification, `reconcileProfiles` retains its presentation and rechecks at approximately 1, 3 and 7 seconds from the first stable failure. Changed bytes cannot be served during this period. Timeouts and inconclusive reads preserve that installation for a later scan. A confirmed loss clears its active ID if no winner remains. Repair makes it selectable again.

`deleteProfile` matches `id`, `revision` and `fileName`, marks the ID as deleting and scans for other verified copies. An inconclusive scan can block deletion. It removes the selected file last, then publishes the remaining list and clears a missing selection. The deletion generation invalidates earlier work for this ID even if deletion fails. Previously removed siblings are not rolled back. History and imported books remain.

## 5. Data architecture

### Identity and consistency

The [manifest](../src/common/readium/customization/manifest.ts), [provisioned model](../src/common/redux/states/customization.ts) and optional [host release](../projects/customization-profile-server/release.mjs) use different identifiers. Choosing the right one is essential when diagnosing a stale screen or rejected update.

| Value | Meaning | Where it matters |
| --- | --- | --- |
| `manifest.identifier` → `id` | Stable URI string | Groups installations, ties history to a profile and selects the active one. Changing it creates a different profile. |
| `manifest.version` | Schema integer, currently `1` | Determines format compatibility. Keep it at `1` when publishing new content in this format. |
| Provisioned `version` | `Date.parse(modified ?? created)` in epoch milliseconds | Orders editions and records the last welcome seen. Dates that parse to the same millisecond tie. |
| `contentHash` | Signed hash of resource names and bytes | Detects resource changes independently of ZIP compression or order. |
| `revision` | SHA-256 of [sorted-key JSON](../src/common/utils/json.ts) for the manifest without `signature`. Unsigned development drafts also append the computed resource hash to the hash input. | Identifies content across filenames and signatures. Changes invalidate asset URLs and drive refresh. |
| File revision | Device, inode, size, nanosecond modification and change times | Detects local replacement or edits. A managed rename or hard-link removal can refresh change time if the other fields still match. |
| `profileAssetDigest` | SHA-256 of one decompressed resource | Matches a bundled book across profile revisions. |
| Hosted release tag and checksum | Unix second, with an optional legacy suffix, and SHA-256 of the entire ZIP | Selects the HTTP representation and checks the stored object. Repacking identical content can change this checksum. |

### Ownership and lifetime

This is a logical relationship model. `PROFILE_ID` represents a value shared across structures. The model describes a stable selection after reconciliation, with at most one global selection and one selected archive per ID. An ID can retain history without an installation. These entities span memory and files.

```mermaid
erDiagram
    PROFILE_ID ||--o| INSTALLATION : identifies
    PROFILE_ID ||--o| WELCOME_HISTORY : retains
    PROFILE_ID |o--o| SELECTION : names
    INSTALLATION ||--|| PRESENTATION : provides
    INSTALLATION ||--|{ VERIFIED_ENTRY : pins
    INSTALLATION ||--o{ PUBLICATION_VIEW : offers
    INSTALLATION ||--o| UPDATE_STATUS : tracks
    PROFILE_ID {
        string id
    }
    INSTALLATION {
        string fileName
        number version
        string revision
        string selfLinkUrl
    }
    WELCOME_HISTORY {
        number version
    }
    VERIFIED_ENTRY {
        string name
        number size
        string digest
    }
    UPDATE_STATUS {
        string requestId
        string revision
        string status
        string outcome
    }
```

| Owner | Data and lifecycle |
| --- | --- |
| Filesystem | [`USER_DATA_FOLDER`](../src/common/constant.ts) is Electron's `app.getPath("userData")`. Its `custom-profiles` child contains the managed archives. Cold scans remove recognized abandoned transfer names older than 24 hours. Arbitrary `.part` files are ignored. |
| Main Redux persistence | [`convertDiffableReduxState`](../src/main/redux/sagas/persist.ts) retains `customization.activate` and `history`, writes an empty `provision` and omits lock, updates and welcome visibility. [`di.ts`](../src/main/di.ts) locates `state.json`, `state.runtime.json` and `state.patch.json` in `config-data-json` or its `-dev` variant. [Store hydration](../src/main/redux/store/memory.ts) can recover from the runtime snapshot and patches. It resets an old lock and filters legacy string-version history when encountered. |
| Main process memory | `verifiedArchives` and `fileRevisions` are WeakMaps keyed by the actual provisioning objects. The `checks` WeakMap holds request ownership, HTTP validators and cooldown. An independent reinstall starts fresh even with identical content. A successful self-update transfers its running check to the new object before completion. |
| Window stores | `provision` contains `ICustomizationProfileProvisioned[]`. `selectActiveProfile` joins `activate.id` to this list. Main and Library track `updates`. The Library controls its local `welcomeScreen.enable`. |
| Publication storage | An imported book has its own lifecycle. [`buildOpdsPublicationDocumentPatch`](../src/main/tools/publicationDocument.ts) records its OPDS source, including the verified entry digest when available. |

### From manifest to live UI

[`buildProvisionedProfile`](../src/main/customization/provisioning.ts) projects both palettes, displayable link fields, authentication metadata, title, description, first logo URL, first `self` address and converted publications. A bad logo reference rejects the profile. A publication that fails conversion can be logged and skipped individually. Extra manifest fields do not automatically become presentation fields.

- **Theme and logos.** `watchProfileTheme` updates sixteen `--theme-<color>_<scheme>` root properties on startup and changes of active ID or revision. Deactivation removes the overrides. [`ProfileLogo`](../src/renderer/library/components/customization/ProfileLogo.tsx) measures the container and display density. [`selectProfileLogo`](../src/common/readium/customization/selectProfileLogo.ts) prioritizes aspect fit, then SVG, then a bitmap requiring the least scaling without upscaling if possible. Ties retain manifest order. Without a usable measurement or dimensioned variant it uses the first logo.
- **Welcome.** [`CustomizationProfileDialog`](../src/renderer/common/components/customizationProfileDialog.tsx) opens on activation if there is no history or the recorded numeric version differs. Dismissal records the displayed version. Checking the suppression option stores the ID with no version, suppressing future welcomes. When no welcome URL is configured, dismissing the fallback acknowledges the edition. An unfinished or failed fetch alone does not acknowledge the new version. Dismissal while a replacement loads can acknowledge the previous displayed edition.
- **Pages.** [`CustomizationPage`](../src/renderer/library/components/customization/Customization.tsx) validates the current route against localized links. A retained page keeps its old document while fetching a new revision, cancels obsolete requests and attempts to restore focus by element ID or heading. A failed fetch or rejected document shows an alert. An unavailable route redirects to `/home`.
- **Books.** Main clones OPDS publication data, upgrades `//` references to HTTPS, rewrites relative links and images to internal URLs and attaches known digests. [`OpdsFeedViewConverter`](../src/main/converter/opds.ts) produces the view. Main adds `profileSource = { id, revision }`. [Home](../src/renderer/library/components/catalog/Catalog.tsx) displays the cards. An [open details dialog](../src/renderer/common/redux/sagas/dialog/publicationInfoOpds.ts) refreshes only for the same profile and the same unique work identifier at the same card position. Otherwise it closes. Obsolete details requests are cancelled.
- **Import.** [`importFromLinkService`](../src/main/redux/sagas/api/publication/import/importFromLink.ts) checks the installed revision and supported MIME-derived extension, extracts to an exclusive temporary file, verifies the bytes before normal import and cleans up afterward. [`PublicationRepository.findByOpdsPublication`](../src/main/db/repository/publication.ts) matches media type, acquisition URL and either work ID or self URL. With a current digest, matching can use the same exact profile ID and normalized entry path across revisions, including legacy URLs. If any matching record has a digest, the digest must match. When none has a digest, older imports can match by metadata alone.

## 6. Interface contracts

### Manifest, archive and trust

The [minimal draft-07 schema](../src/common/readium/customization/profile.schema.ts) and `validateProfileManifest` define what the shared verifier accepts. The TypeScript interface is more restrictive in places. For example, the schema allows missing `images` and missing link `properties`. The editor adds authoring checks for colors, language tags and paths. It does not authenticate imported signatures.

| Field | Contract |
| --- | --- |
| `version`, `identifier` | Required integer equal to `1` and a URI string. |
| `created`, `modified` | Creation required, modification optional. Date-time with uppercase `T`, seconds, optional fraction and `Z` or signed `HH:MM` offset. Desktop requires a finite parsed release time. |
| `title`, `description` | Required string or object with string values. [`convertMultiLangStringToString`](../src/common/language-string.ts) uses the first case-insensitive locale or base-language match, then `_`, unknown language, English and the first key. |
| `theme.color.light` and `theme.color.dark` | Each requires string values for `neutral`, `primary`, `secondary`, `border`, `background`, `appName`, `scrollbarThumb` and `buttonsBorder`. The schema does not parse CSS colors. |
| `images`, `links`, `publications` | Optional arrays of objects. Image `width` and `height`, when present, are positive integers. Further checks depend on the packer and consumer. |
| `signature`, `contentHashAlgorithm`, `contentHash` | Signed archives require all three. The algorithm is `sha256-v1`. The verified hash is 64 lowercase hexadecimal digits. |

The [CLI's `resourcePaths`](../projects/customization-profile-cli/src/profile.ts) collects only top-level images and links and those directly under publications. Declare images used solely by HTML or CSS as manifest resources too. The CLI skips scheme URLs, `//` references and fragments. It checks normalized local paths, requires regular files within the real source directory and verifies referenced entries. `pack --self-url` replaces all `self` links with one HTTP(S) URL without credentials or a fragment, leaving the source unchanged. `pack` and `verify` exit with `0` on success or `1` on error, with diagnostics on stderr.

[`verifyProfileArchive`](../src/common/readium/customization/profileArchive.ts) applies these checks in order.

1. Open a ZIP with strict filenames. Normalize entry names with POSIX rules and Unicode NFC. Reject unsafe paths and normalized duplicates. Require a literal root `manifest.json` of at most 16 MiB uncompressed. Check its CRC32, parse UTF-8 JSON and validate the schema and version.
2. Require `signature.key` to equal the trusted SPKI PEM after trimming and `signature.algorithm` to equal `https://www.w3.org/2008/xmlsec/namespaces.html#ECKeyValue`. Verify hex `signature.value` over the UTF-8 `JSON.stringify` representation of the parsed manifest with the top-level signature omitted. The CLI signs with ECDSA P-521 and SHA-256. **Property order matters for signing.** Sorting keys is a separate step for Desktop revision identity.
3. Stream every other entry, checking CRC32 and collecting its decompressed size and SHA-256. Sort by normalized UTF-8 name bytes. For each entry concatenate the four-byte big-endian name length, name bytes and 32 raw digest bytes. SHA-256 of all records must match `contentHash`. Finally pin the original manifest digest for later reads.

[Webpack key selection](../webpack.config-preprocessor-directives.js) uses `resources/customization-profile-keys/prod/public.pem` only when both `THORIUM_TELEMETRY_SECRET` and `THORIUM_TELEMETRY_SECRET_DATA` are truthy. Otherwise it selects the public development key. [The main build](../webpack.config.main.js) excludes the key directory from copied assets. The development pair is public test data.

Independently, `__TH__IS_DEV__` means `NODE_ENV !== "production"`. Development imports and scans may accept an **absent** signature. They still hash resources and check ZIP integrity. A supplied invalid signature fails. Self-updates always require a valid signature. Current Desktop and primary CLI verification reject signed archives lacking the current hash algorithm. The [legacy CRC32 format](../projects/customization-profile-cli/README.md#thorium-v351) is for older clients only.

### Link relations and document policy

| Relation | Resolution and fallback |
| --- | --- |
| `images[].rel = "logo"` | Every logo must have a nonblank `href` to a packaged entry other than `manifest.json`. |
| `links[].rel = "welcome-screen"` | First exact locale, otherwise first English or language-neutral link. A separate first `welcome-screen` image can accompany loaded HTML. Missing or unusable HTML yields fallback text. |
| `links[].rel = "screen"` | All exact-locale links, otherwise English and language-neutral links in manifest order. Both HTML relations accept an omitted type or `text/html`. [`/profile/:screenId`](../src/renderer/library/customization/route.ts) encodes the literal `href` as unpadded UTF-8 base64url and resolves only against the active localized set. |
| `links[].rel = "catalog"` | [Library navigation](../src/renderer/library/components/layout/LibraryHeader.tsx) adds each link with a parseable host. The OPDS route root derives from the host. Activation considers only the first catalog. |
| `links[].rel = "self"` | Only the first matching link supplies the update URL. An unusable first link disables checks even if a later one is valid. |

[`prepareProfileDocument`](../src/renderer/common/customization/profileDocument.ts) uses DOMPurify's HTML profile. It removes scripts, frames, forms, embedded objects and attributes that can target application controls. [Resource rewriting](../src/renderer/common/customization/profileResourceUrl.ts) resolves packaged paths relative to the document or package root. Automatic media and CSS loads can use package resources, fragments and allowed image, audio or video data URLs. Remote candidates are filtered. User-followed hyperlinks are separate.

[`prepareProfileCss`](../src/renderer/common/customization/style.ts) emits parsed rules, allowing ordinary styles and nonempty `@media` or `@supports` groups. Navigation requires one `h1`, converts inner `main` landmarks to sections and rejects a document with an unsafe stylesheet. The [selector policy](../src/renderer/common/customization/selectorCssParser.ts) confines rules to `.custom-profile-screen`, optionally under a supported `body[data-theme]` condition. Welcome content drops invalid sheets individually and wraps accepted sheets in `@scope`. [`ProfileDocument`](../src/renderer/common/components/ProfileDocument.tsx) mounts the fragment in the Library DOM.

### IPC messages and outcomes

Initial snapshots use [`WIN / ID_RESPONSE`](../src/common/ipc/win.ts) and [`READER_INIT / REQUEST`](../src/common/ipc/reader.ts). Subsequent [`SYNC`](../src/common/ipc/sync.ts) messages carry `{ type, payload: { action }, sender }` with `RENDERER_ACTION` or `MAIN_ACTION`. [Main middleware](../src/main/redux/middleware/sync.ts) skips the originating renderer when forwarding. The table gives the normal producers and consumers of the [action contracts](../src/common/redux/actions/customization). Prefix each action suffix with `CUSTOMIZATION_`.

| Action suffix | Normal direction | Payload and handling |
| --- | --- | --- |
| `ACQUIRE_PROFILE` | Main events or Library → main saga | `{ httpUrlOrFilePath }`. Main also forwards this action to other windows. Empty input and unsupported local extensions are ignored by the saga. |
| `REQUEST_ACTIVATION` | Library → main | `{ id, startup }`. Only `startup: false` requests a selection change. |
| `ACTIVATE_PROFILE_ID` | Main → windows | `{ id }`. Empty string means default. |
| `ACTIVATING_LOCK` | Main → windows, Library → main on release | `{ state, lockInfo?, expectedActivation? }`. Release must match the current activation token. |
| `PROVISION_PROFILE` | Main → windows | `{ provsionedPackages, errorPackages }`. The spelling is part of the wire contract. The [reducer](../src/common/redux/reducers/customization/provision.ts) keeps only the winners. Rejections can include verified losers. |
| `CHECK_UPDATE` | Library → main | `{ id, revision }` guards against a stale Settings row. |
| `UPDATE_STATUS` | Main → Library | `{ id, revision, requestId, status, outcome?, lastChecked?, nextRetry? }`. Status is `checking` or `completed`. Times are epoch milliseconds. |
| `DELETE_PROFILE` | Library → main | `{ id, revision, fileName }` must still identify the selected archive for that ID. |
| `WELCOME_SCREEN` | Library local | `{ enable }` controls visibility. |
| `ADD_HISTORY` | Library → main and other windows | `{ id, version }` replaces the record for this ID. An absent version means permanent suppression. |
| `TRIGGER_OPDS_AUTHENTICATION` | Library → main | `{ profileId?, catalogHref, opdsAuthenticationHref }`. The profile helper supplies the ID. All three values must match the active profile's derived request. |

[Update status reduction](../src/common/redux/reducers/customization/updates.ts) prunes stale revisions and rejects late completions for other request IDs. `updated` can complete after the old row was pruned. `superseded` removes obsolete status without presenting an error. Besides `updated`, `unchanged`, `older` and `conflict`, the UI distinguishes `invalid` (verification or identity), `unavailable` (transfer or local access failure) and `timeout`. The latter two offer **Try again**. Interactive failures use localized [notification keys](../src/resources/locales/en.json) such as `profileBusy`, `profileProvisionFailed`, `profileTimeout` and `profileDeleteFailed`. There is no separate numeric desktop error API.

### Download and self-update HTTP contract

[`fetchProfile` and `transferProfile`](../src/main/customization/transfer.ts) issue a GET through [`httpGet`](../src/main/network/http.ts) with `omitSession: true`, manual redirects and problem-details parsing disabled. The endpoint must work without the OPDS cookie jar or authentication token.

- Initial remote acquisition requires HTTPS. An installed `self` link may use HTTP or HTTPS. Embedded credentials are rejected. Up to 20 redirects using 301, 302, 303, 307 or 308 are followed with a valid `Location`. Upgrading HTTP to HTTPS is allowed. Downgrading HTTPS is rejected.
- A download needs a successful 200 with a nonempty body. A partial response is insufficient. Transfer does not establish trust in a media type or filename. Verification determines acceptance.
- A direct response may supply a syntactically valid `ETag`, otherwise a canonical `Last-Modified` no later than `Date` or the local clock if the date is unusable. Reuse requires absent `Vary` or only `Accept-Encoding`. Successful verified identical or updated content can retain the validator for this installation and unchanged self URL.
- Subsequent checks send `If-None-Match` or `If-Modified-Since` only to the initial URL. Redirects drop the condition. A 304 is accepted only for a direct conditional request. For an ETag condition, a returned ETag must match after ignoring the weak prefix. An unsolicited 304 fails.

### Optional publisher and Worker

[`publishProfile`](../projects/customization-profile-server/publish.mjs) verifies a snapshot with the CLI before upload. Folder mode generates the download address and signs current and legacy editions. Prebuilt publication accepts a current archive and an optional legacy companion. A pair must agree on signing key, identifier, parsed release time and first self URL. The publisher requires a positive, nonfuture Unix second strictly later than the previous release after flooring.

The publisher stores immutable `<customer>/<name>/<tag>-<zipSHA256>.thorium` objects, then conditionally writes `latest.json` containing `{ timestamp, current, legacy? }`. The digest fields name the corresponding archives. `If-Match` on the old pointer or `If-None-Match: *` on creation prevents a stale writer from overwriting a concurrent release. Interrupted writes can leave unreferenced objects. Retries check existing bytes before reuse.

The [Worker](../projects/customization-profile-server/server.mjs) exposes public `GET` and `HEAD /customer/<customer>/profile/<name>/download`. Each name uses 1–63 lowercase ASCII letters or digits with optional single `.`, `_` or `-` separators. [Wrangler](../projects/customization-profile-server/wrangler.json) binds the private bucket as `PROFILES`. Publishing requires separate bucket write access. Route names provide no access control.

| Worker response | Meaning |
| --- | --- |
| 200 | `application/vnd.edrlab.thorium+zip`, attachment filename, length, quoted tag and `Cache-Control: public, no-cache`. HEAD omits bytes. |
| 304 | Matching `If-None-Match`, or exact `If-Not-Modified` if the former is absent. Older clients also have an ISO timestamp compatibility path. |
| 404 / 405 | Unknown route, missing release or missing requested legacy edition / unsupported method. |
| 502 | Invalid pointer, missing or inconsistent referenced archive, or storage failure. |

An `EDRLab.ThoriumReader/<version>` product token before 3.6 selects the legacy edition with a `-legacy` tag suffix. Other agents, including the current Desktop HTTP client's `thorium-desktop`, select the current edition. The Worker checks the R2 checksum against the pointer. The publisher and Desktop perform signature verification. Preserve variant-specific ETags at proxies because the Worker omits `Vary: User-Agent` and `Last-Modified`.

### Internal asset protocol

[`profileUrl.ts`](../src/common/readium/customization/profileUrl.ts) constructs `thoriumhttps://0.0.0.0/custom-profile-zip/v2/<id64>/<revision>/<entry64>`. The two encoded segments must round-trip as unpadded UTF-8 base64url. The revision is 64 lowercase hex digits. Lookup ignores query and fragment. Legacy URLs are recognized only for matching stored publication metadata.

The default Electron session can resolve **any provisioned** ID and revision, including inactive logos in Settings. The streamer rejects publication and PDF webview requests with 500. [`profileAssetResponse`](../src/main/streamer/profileAssetResponse.ts) sets `no-store` and `nosniff`. Its helper-level contract is 200 for a complete GET or metadata-only HEAD, 206 for one satisfiable parsed byte range, 416 for multiple or unsatisfiable parsed ranges and 404 for failed resolution or reads. HEAD uses the pinned size without reopening the ZIP. GET checks the current file stamp, entry size and full decompressed digest before returning any bytes, even for a range. See the adapter caveat in section 9.

### Catalog authentication

[`triggerOpdsAuth.forProfile`](../src/common/redux/actions/customization/triggerOpdsAuthentication.ts) uses `properties.authenticate.href` when its type is `application/opds-authentication+json` or `application/vnd.opds.authentication.v1.0+json`. Otherwise it sends an empty authentication address to request discovery from the catalog.

`watchProfileCatalogAuthentication` compares the profile ID and both endpoints with the current selection. It shares a matching running task and cancels one whose inputs changed. `triggerCatalogOpdsAuthentication` uses the normal session-aware HTTP and OPDS transformer. It can follow one different authentication-document, authenticate or bookshelf link. Inline navigation to a credentials URL requires a matching feed from `findAllFeeds`. Otherwise it requests an OPDS refresh. Failure reports `authenticationFailed`. Activation does not itself persist a catalog subscription.

## 7. Non-functional requirements

These are implemented limits and observable properties. The repository does not establish a profile size budget, target startup time, supported installation count or service availability objective.

| Concern | Mechanism and consequence |
| --- | --- |
| Latency and cancellation | `runProfileStage` gives transfer and verification **separate** 30-second inactivity and ten-minute overall deadlines. Single-file watcher verification uses the same guard. A full scan applies a ten-minute deadline **per file**, sequentially. Abort signals stop outstanding work where supported. |
| Filesystem reliability | [`profileLockDelay`](../src/main/customization/filesystem.ts) retries staging rename, promotion or deletion after 100, 300 and 900 ms for `EBUSY`, `EACCES` or `EPERM`. Promotion rechecks identity after waiting. Deletion rescans. |
| Resource use | Cold verification reads every decompressed entry. Later scans reuse unchanged results. Transfer and book extraction stream bytes. Display asset GETs buffer the full entry. More archives increase scan time and larger presentations increase IPC payloads per window. |
| Network cost | Conditional GET avoids retransferring unchanged bytes. The OPDS client uses its own default 30-second HTTP timeout. Book details race each entry-link lookup against 20 seconds. Neither is the self-update retry timer. |
| Security | Production acceptance depends on the embedded key. Signed content still passes the document policy. [The shared HTTP agent](../src/main/network/http.ts) sets `rejectUnauthorized: !__TH__IS_DEV__`. Use a production-mode build with the intended key to verify distribution behavior. |
| Accessibility | Settings uses a radio group and live status, preserves focus when an update button disappears and disables selection while busy. Page changes restore focus when possible. The Library owns the main landmark. |
| Observability | Settings shows the result, last check and optional retry time. Scheduling uses `performance.now()`, display uses wall time. Activation calls `logEvent("profile_activate")`. [Page analytics](../src/renderer/library/analytics/pageView.ts) use generic page names and synthetic locations. See [telemetry](telemetry.md). |
| Maintainability | Shared schema and verifier constrain format drift. Renderer projections and generated editor validation require explicit updates when the contract changes. |

## 8. Architecture decisions

The first choice is documented in the release notes. The remaining rationale and alternatives are engineering interpretations of the implementation. The source does not establish which options the team formally considered.

| Implemented choice | Rationale | Trade-off and possible alternative |
| --- | --- | --- |
| Declarative package shared across Desktop builds | Avoid a provider-specific application fork. | Customization is limited to supported fields. A fork would permit arbitrary UI changes at the cost of separate releases. |
| Main verifies and retains proof in memory | Centralize filesystem access and prevent a serialized view from authenticating bytes. | Reverification adds startup work. A persistent verification cache would need invalidation and tamper protection. |
| Stable selection by ID, assets by revision, books by digest | Refresh the active presentation while recognizing unchanged book bytes. | More identities must stay consistent. Filename-only addressing would permit stale resource reuse. |
| Stage, rename and reconcile | Keep incomplete transfers out of discovery and recover external changes. | Filesystem events can arrive late or be lost. An application-only database would simplify coordination but change administrator deployment. |
| Activation-triggered checks plus manual checks | Limit background traffic and allow explicit recovery. | An uninterrupted session can miss a release until the next trigger. Periodic polling would introduce a new scheduling and traffic policy. |
| Sanitized fragments in Library DOM | Keep keyboard navigation and focus under Library control. | Markup, CSS and resource filtering become part of the trust boundary. A sandboxed frame would require separate focus and navigation integration. |

## 9. Risks and limitations

### Troubleshooting by symptom

| Symptom | First checks and recovery |
| --- | --- |
| Profile absent or installation failed | Verify the actual archive against the target build's public key with the [CLI](customization-profile-cli.md#sign-and-verify). Check root manifest, timestamps, current hash algorithm, logo paths and directory permissions. Repack from trusted sources if verification fails. |
| No update button or unexpected full download | Inspect the **signed** first `self` link. Check credentials, redirects, `Vary` and ETag formatting. A restart loses validators. Test the endpoint without an OPDS session. |
| Edition rejected or unchanged | Compare ID and parsed timestamps, then revision. For hosted rollback, re-sign the earlier content with a later `modified` second. Do not edit the signed JSON. |
| Selection disappears after external deployment | Check archive validity, directory identity and file replacement timing. Write a complete `.part` beside the destination, close it and rename it to `.thorium`. After fallback, explicitly reselect a repaired profile. |
| Page missing, blank or showing an alert | Check exact locale, link type, entry name and whether the asset was included. Confirm one heading and scoped selectors. Inspect Library fetch errors and compare the URL revision with the installed revision. |
| Welcome repeats or never returns | Compare history with the displayed edition. An omitted history version suppresses future welcomes. A failed welcome fetch may leave the edition unacknowledged. Reinstalling the same ID retains its history. |
| Catalog sign-in absent | Inspect the first catalog, authentication media type and matching feed. A content refresh alone does not initiate login. Check OPDS diagnostics separately from the package download. |
| Profile stays busy | Inspect `customization.lock.state` and token. For `ACTIVATING`, check the Library handshake and acknowledgement. Reopening the Library can complete the handoff. No explicit acknowledgement timeout was found. |

Useful debug namespaces include `readium-desktop:main:redux:sagas:customization`, `readium-desktop:main#utils/customization/provisioning`, `readium-desktop:renderer:library:saga:customization` and `readium-desktop:main:redux:sagas:opdsAuthentication`. Correlate filename, ID, revision and request ID in state. Redact local paths and URLs before sharing diagnostics.
