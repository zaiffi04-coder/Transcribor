# CI / Release Plan (GitHub Actions)

Status: **workflows and native adapters are present and verified in GitHub Actions; the Whisper engine
is still unconfigured**. The repository is pushed to `zaiffi04-coder/Transcribor` on `master`. CI run
`46228973715` is green for unit tests, typecheck, web builds, Playwright/axe and XIAS design gates.
Android build run `46229097720` produced an installable debug-key signed APK/AAB and passed
`apksigner`, `aapt2` and `jarsigner` verification. The workflows below build both shells end-to-end;
engine/pinning work is tracked separately in `docs/TASKS.md`.

## 1. Target outcomes

| Target | Runner | Trigger | Output |
|---|---|---|---|
| Continuous checks | `ubuntu-latest` | pull request + push to any branch | typecheck, unit tests, web build, browser/axe and XIAS design gates |
| Windows desktop | `windows-latest` | manual dispatch or `v*` tag | unsigned (later signed) NSIS `.exe`, optional `.msi` |
| Android mobile | `ubuntu-latest` | manual dispatch or `v*` tag | release-key signed `.apk` + `.aab`, or debug-key signed fallback when secrets are absent |
| Release | orchestration | push tag `v*` | draft GitHub Release containing both artifacts |

No Whisper model weights are downloaded in CI. Models stay a runtime, user-initiated, checksum-verified
download (see `docs/SECURITY-PRIVACY.md`).

## 2. Prerequisites before workflows can work

1. **Push this repo to GitHub.** `git remote -v` is currently empty.
2. **License — done:** MIT (`LICENSE`) with `THIRD_PARTY_NOTICES.md`.
3. **Scaffold real apps — done:**
   - `apps/desktop`: Tauri v2 shell with `src-tauri/tauri.conf.json`, `Cargo.toml`, capabilities, icons.
   - `apps/mobile`: Vite React app + committed `android/` Capacitor platform project.
4. **Implement the native engine (still pending):**
   - The adapter command/plugin surfaces, cancellation, progress, cleanup, and export are implemented.
   - Commit or submodule `whisper.cpp` at a fixed revision; record license/checksum in `THIRD_PARTY_NOTICES.md`.
   - Desktop: `whisper-rs` or CMake binding to the pinned whisper.cpp; provision ffmpeg/ffprobe and pin model digests.
   - Android: implement the existing `externalNativeBuild` JNI stub with pinned whisper.cpp and MediaCodec extraction.
5. **Build scripts — done:** root `build`, `build:desktop`, `build:mobile`, `tauri:build`, `cap:sync`.
6. **Create GitHub secrets/variables** (§6) for signed Android and optional FFmpeg sidecar.

## 3. Workflow layout

```text
.github/workflows/
  ci.yml                  # PR/push: fast checks, no native builds
  build.yml               # workflow_dispatch: target=both|desktop|android, artifacts only
  release.yml             # push tags v*: create/update draft release with both targets
  _build-desktop.yml      # reusable workflow (workflow_call)
  _build-android.yml      # reusable workflow (workflow_call)
```

`build.yml` and `release.yml` call the same reusable workflows with an input
`upload_to_release: false/true`. This avoids duplicated job YAML and guarantees that a manual build
and a release build use the same steps. `build.yml` also accepts a `target` input
(`both`, `desktop`, or `android`) so a single platform can be built without rebuilding the other.

### `ci.yml`

- `actions/checkout@v4`.
- `actions/setup-node@v4` with `node-version-file: .nvmrc`, `cache: npm`.
- `npm ci`.
- `npm test` (core and UI helpers).
- `npm run typecheck` (all workspaces).
- `npm run build` (core + both web bundles).
- `npx playwright install chromium`, then `npm run test:e2e` for responsive, axe, keyboard, focus-trap
  and dark-theme checks against a self-contained harness.
- `npm run test:design-gates` with `DS_REQUIRE_BROWSER=1` for the pinned XIAS render gates against
  the app harness. The kit's `accuracy_report.mjs` audits the kit's own examples, not this app, so it
  is not part of our gate.
- No Rust/Gradle here.

### `_build-desktop.yml`

Runs on `windows-latest`:

1. Checkout, Node via `.nvmrc`, `npm ci`.
2. `dtolnay/rust-toolchain@stable`.
3. `swatinem/rust-cache@v2` with `workspaces: 'apps/desktop/src-tauri -> target'`.
4. Verify tag matches app version (release mode only):
   compare `GITHUB_REF_NAME` (`vX.Y.Z`) with `tauri.conf.json` version.
5. Provision the FFmpeg sidecar **only when** repo variables `FFMPEG_URL` and `FFMPEG_SHA256`
   are set; the binary is downloaded and SHA256-verified into `apps/desktop/src-tauri/binaries/`.
6. Build with `npm run tauri:build -- --bundles nsis`. The same step runs for manual and release
   builds; `tauri-apps/tauri-action` is intentionally not used because the project is already
   scaffolded and this keeps artifact/release handling explicit.
7. Upload artifact `transcriptor-windows-x86_64` containing `*.exe` / `*.msi`. In release mode the
   same files are attached to the draft release with `softprops/action-gh-release@v2`.

### `_build-android.yml`

Runs on `ubuntu-latest`:

1. Checkout, Node via `.nvmrc`, `npm ci`.
2. `actions/setup-java@v4` with Temurin JDK **21** and Gradle cache.
3. `android-actions/setup-android@v3`, then install `platforms;android-35`,
   `build-tools;35.0.0`, `ndk;27.2.12479018`, and `cmake;3.22.1`.
4. `npm run build:mobile` producing `dist/`.
5. `npm run cap:sync` (Capacitor v7) to regenerate native plugin config and copy web assets.
6. Restore keystore from `ANDROID_KEYSTORE_BASE64` into `apps/mobile/android/app/release.jks`
   when the secret exists; otherwise Gradle signs the release outputs with the standard debug key
   so the APK is installable. The debug-key AAB is not valid for Play Store upload.
7. `./gradlew assembleRelease bundleRelease --no-daemon` with signing values from environment.
   `app/build.gradle` only applies `signingConfigs.release` when all four signing env vars are set.
8. Verify signature with `apksigner verify --print-certs --verbose`, inspect package metadata with
   `aapt2 dump badging`, and verify the AAB archive with `jarsigner -verify`.
9. Upload artifact `transcriptor-android` containing `*.apk` and `*.aab`.
10. Release mode: upload both files to the same draft release using
    `softprops/action-gh-release@v2` with `tag_name: ${{ github.ref_name }}`.

## 4. Release flow

- Tag `v0.1.0` → `release.yml` → `prepare` creates/reuses one draft release → both reusable
  builds upload into it.
- Version guards in both reusable workflows compare the tag with `tauri.conf.json`, the app
  `package.json` files, and Android `versionName`; a mismatch fails the build.
- A final `publish` job runs only when repo variable `PUBLISH_RELEASES` equals `true`. It uses the
  `release-approval` environment, then publishes with `gh release edit --draft=false --latest`.
- Manual `build.yml` always uses `upload_to_release: false`, so it never touches releases.

## 5. Native / third-party strategy in CI

| Component | Strategy | Why |
|---|---|---|
| whisper.cpp | Pinned submodule or vendored snapshot; CMake builds on both platforms | Reproducible, offline-capable, license-recorded |
| Windows FFmpeg | Pinned static binary + SHA256 check, bundled as Tauri sidecar | No system dependency on user machines |
| Android audio | MediaCodec/MediaExtractor first; no FFmpeg download | Smaller APK, no extra license |
| Models | Not in CI; user downloads tiny/base/small at runtime | Artifact size, privacy, checksum control |
| Updater | Deferred; do not enable `createUpdaterArtifacts` until key management exists | Avoid pushing unverified updates |

## 6. Secrets and environments

| Secret | Used by | Notes |
|---|---|---|
| `ANDROID_KEYSTORE_BASE64` | Android | base64 of release `.jks`; back it up outside GitHub — losing it breaks updates |
| `ANDROID_KEYSTORE_PASSWORD` | Android | store password |
| `ANDROID_KEY_ALIAS` | Android | key alias |
| `ANDROID_KEY_PASSWORD` | Android | key password |
| `WINDOWS_CERT_BASE64` / `WINDOWS_CERT_PASSWORD` | Windows (optional) | only when code signing is available |
| `TAURI_SIGNING_PRIVATE_KEY` / password | Windows (later) | only if Tauri updater is enabled |
| `GITHUB_TOKEN` | all | automatic; `contents: write` only where release upload happens |

Repository variables (not secrets):

| Variable | Used by | Notes |
|---|---|---|
| `FFMPEG_URL` | Windows | Optional pinned static FFmpeg download URL; sidecar step is skipped when unset |
| `FFMPEG_SHA256` | Windows | Required when `FFMPEG_URL` is set |
| `PUBLISH_RELEASES` | Release | Set to `true` to enable the approval-gated publish job; drafts remain the default |

Start with **unsigned Windows builds** and **signed Android releases** (installable debug-key fallback
when keystore secrets are absent). Windows SmartScreen warnings are expected until signing/reputation is
established.

## 7. Implementation order

1. ✅ Repo hygiene done (UI barrel, fixture exceptions, stale docs, MIT license); GitHub push still pending.
2. ✅ Scaffold `apps/desktop` and `apps/mobile`; commit `src-tauri/` and generated `android/`.
3. Implement shared contract adapters in Rust and Kotlin/JNI (pending).
4. ✅ Add `ci.yml` and verify tests/typecheck/web builds locally.
5. ✅ Add `_build-desktop.yml`, `_build-android.yml`, and `build.yml`; verify artifacts on GitHub.
6. Add signing secrets/variables and `release.yml`; produce a draft Release for `v0.1.0` (workflow present, secrets pending).
7. ✅ Signature verification and generated release notes are wired; publish approval is gated by `PUBLISH_RELEASES`.

## 8. Definition of done

- PR checks pass without secrets.
- Manual `build.yml` produces an installable `.exe` and `.apk`.
- Tag `vX.Y.Z` produces one draft release with both artifacts.
- APK signature verifies with `apksigner`.
- Version guard prevents mismatched tags.
- No secrets, keystores, model weights, or transcripts are committed.
- Third-party licenses and pinned revisions are recorded in `THIRD_PARTY_NOTICES.md`.
