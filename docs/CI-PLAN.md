# CI / Release Plan (GitHub Actions)

Status: **workflows, native adapters and pinned local engines are implemented and CI-verified**.
The repository is pushed to `zaiffi04-coder/Transcribor` on `master`. CI run `46234816450` was green
for unit tests, typecheck, web builds, Playwright/axe and XIAS design gates. Native build run
`46233251192` produced the Windows NSIS `.exe` and installable debug-key signed APK/AAB; the APK
passed `apksigner` and `aapt2` verification. Desktop verification run `46234817604` additionally
extracted the NSIS installer and verified the bundled `ffmpeg.exe`, `ffprobe.exe`, and
`FFmpeg-LICENSE.txt` by SHA-256. Real-machine and device smoke tests remain; see `docs/TASKS.md`.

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
4. **Native engine — implemented, pending fresh CI verification:**
   - Adapter command/plugin surfaces, cancellation, progress, cleanup, and export are implemented.
   - `third_party/whisper.cpp` is a git submodule pinned to `v1.9.6` commit
     `96ec4d9823e9d0211944172da35f9f29134af990`; licenses/pins are in `THIRD_PARTY_NOTICES.md`.
   - Desktop: pinned `whisper-rs 0.16.0` / `whisper-rs-sys 0.15.0`, 30 s windows with 1 s overlap,
     abort callback, chunk progress, verified model catalogs, and bundled LGPL FFmpeg sidecars.
   - Android: JNI + MediaExtractor/MediaCodec decode with the pinned submodule and cancellation.
5. **Build scripts — done:** root `build`, `build:desktop`, `build:mobile`, `tauri:build`, `cap:sync`.
6. **Create GitHub secrets/variables** (§6) for signed Android. FFmpeg sidecars are pinned in the
   workflow; no repo variables are needed for desktop.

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
4. Run `cargo test` for the Rust engine/unit tests.
5. Verify tag matches app version (release mode only):
   compare `GITHUB_REF_NAME` (`vX.Y.Z`) with `tauri.conf.json` version.
6. Download the pinned LGPL FFmpeg zip, verify SHA-256, extract `ffmpeg.exe`/`ffprobe.exe` with
   target-triple names into `apps/desktop/src-tauri/binaries/`, and bundle its `LICENSE.txt`.
7. Build with `npm run tauri:build -- --bundles nsis`. The same step runs for manual and release
   builds; `tauri-apps/tauri-action` is intentionally not used because the project is already
   scaffolded and this keeps artifact/release handling explicit.
8. Upload artifact `transcriptor-windows-x86_64` containing `*.exe` / `*.msi`. In release mode the
   same files are attached to the draft release with `softprops/action-gh-release@v2`.

### `_build-android.yml`

Runs on `ubuntu-latest`:

1. Checkout with `submodules: recursive` (pinned whisper.cpp), Node via `.nvmrc`, `npm ci`.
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
| `PUBLISH_RELEASES` | Release | Set to `true` to enable the approval-gated publish job; drafts remain the default |

Start with **unsigned Windows builds** and **signed Android releases** (installable debug-key fallback
when keystore secrets are absent). Windows SmartScreen warnings are expected until signing/reputation is
established.

## 7. Implementation order

1. ✅ Repo hygiene done (UI barrel, fixture exceptions, stale docs, MIT license); GitHub push done.
2. ✅ Scaffold `apps/desktop` and `apps/mobile`; commit `src-tauri/` and generated `android/`.
3. ✅ Implement shared contract adapters in Rust and Java/JNI.
4. ✅ Add `ci.yml` and verify tests/typecheck/web builds locally.
5. ✅ Add `_build-desktop.yml`, `_build-android.yml`, and `build.yml`; verify artifacts on GitHub.
6. ✅ Pin native sources/models, wire FFmpeg sidecars, and verify built artifacts and bundled sidecars.
7. ✅ Signature verification and generated release notes are wired; publish approval is gated by `PUBLISH_RELEASES`. Android signing secrets remain optional.

## 8. Definition of done

- PR checks pass without secrets.
- Manual `build.yml` produces an installable `.exe` and `.apk`.
- Tag `vX.Y.Z` produces one draft release with both artifacts.
- APK signature verifies with `apksigner`.
- Version guard prevents mismatched tags.
- No secrets, keystores, model weights, or transcripts are committed.
- Third-party licenses and pinned revisions are recorded in `THIRD_PARTY_NOTICES.md`.
