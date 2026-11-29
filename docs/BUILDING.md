# Building

This repository was bootstrapped in a constrained mobile environment. The shared packages, React
workspace, both provider adapters, Tauri Rust shell, Capacitor Android platform, and pinned local
Whisper engines are present. This host has no Rust/NDK toolchains; use a full dev machine or GitHub
Actions for platform builds.

## Prerequisites

| Component | Desktop | Android | Notes |
|---|---|---|---|
| Node.js 22 | yes | yes | See root `.nvmrc` |
| Rust stable 1.88+ and cargo | yes | no | Tauri backend; `whisper-rs-sys 0.15` requires 1.88 |
| LLVM/libclang | yes | no | `whisper-rs-sys` generates target-correct FFI bindings during build |
| Tauri CLI/prereqs | yes | no | Windows build deps |
| JDK 21 | no | yes | Capacitor 7 / Gradle 8.11.1 |
| Android SDK 35 + NDK/CMake | no | yes | APK/JNI build |
| whisper.cpp submodule | no | yes | `git submodule update --init --recursive` |
| FFmpeg/ffprobe sidecars | CI-provisioned | optional | Windows probe/normalization; Android uses MediaCodec |

## Bootstrap

```bash
cd Transcriptor
git submodule update --init --recursive
npm ci
npm test
npm run typecheck
npm run build
npx playwright install chromium
npm run test:e2e
```

> Note: on some Android/FUSE filesystems `npm install` cannot create workspace symlinks. If that
> happens, run the install/build in a symlink-capable directory or use GitHub Actions. The committed
> `package-lock.json` is intended for `npm ci` on normal filesystems/CI.

## Desktop

The Windows workflow provisions pinned LGPL FFmpeg/ffprobe binaries into
`apps/desktop/src-tauri/binaries/` before running `cargo test` or `tauri build`; Tauri's build script
validates every configured `resource`/`externalBin` path, so running tests before provisioning fails
with a missing-resource error. The same directory is ignored by git; do not commit the downloaded
executables. For a local build, supply equivalent pinned binaries or use the env overrides below.

```bash
# optional local overrides when not using bundled sidecars
export TRANSCRIPTOR_FFMPEG=/path/to/ffmpeg.exe
export TRANSCRIPTOR_FFPROBE=/path/to/ffprobe.exe

npm run dev:desktop
npm run tauri:build -- --bundles nsis
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml
```

Output: `apps/desktop/src-tauri/target/release/bundle/nsis/*.exe`.

Desktop inference uses `whisper-rs =0.16.0` and `whisper-rs-sys =0.15.0`. Bindings are generated for
the active target from libclang; the crate's pregenerated `src/bindings.rs` contains glibc layout
assertions that do not compile on `x86_64-pc-windows-msvc`, so
`WHISPER_DONT_GENERATE_BINDINGS` is deliberately not set. Windows CI exports `LIBCLANG_PATH` from
the runner's LLVM installation before `cargo test` and `tauri build`. The engine reads only 16 kHz
mono PCM16 WAV, splits it into 30 s windows with 1 s overlap, emits partial events after each window,
and checks an abort flag inside Whisper.

## Android

```bash
git submodule update --init --recursive third_party/whisper.cpp
npm run build:mobile
npm run cap:sync
cd apps/mobile/android
chmod +x ./gradlew
./gradlew assembleRelease bundleRelease
```

Outputs: `apps/mobile/android/app/build/outputs/apk/release/*.apk` and
`apps/mobile/android/app/build/outputs/bundle/release/*.aab`.

The JNI library builds `third_party/whisper.cpp` at pinned commit
`96ec4d9823e9d0211944172da35f9f29134af990`. Audio is decoded with MediaExtractor/MediaCodec into a
temporary 16 kHz mono PCM16 WAV; no audio bytes cross the Capacitor bridge.

When `ANDROID_KEYSTORE_*` secrets are not supplied, Gradle signs these outputs with the default
debug key so the APK is installable. That fallback is not valid for Play Store upload.

## Models

Model ids are unified across desktop and Android: `tiny.en-q5_1`, `base-q5_1`, `small-q5_1`. Files are
stored as `<id>.bin` in the app-private model directory and downloaded from the pinned HTTPS revision
`5359861c739e955e79d9a303bcbc70fb988958b1` only after exact byte-size and SHA-256 verification.
Digests and sizes are in `THIRD_PARTY_NOTICES.md`.

## Browser and accessibility verification

`npm run test:e2e` builds the desktop web bundle, writes a self-contained `e2e/harness.html` plus
`e2e/harness.js`, and runs Playwright with axe-core. It checks 1440, 1024, 768 and 390 pixel viewports, dark theme, keyboard
operation, the language listbox, the model-manager focus trap, a keyboard-only mock job and reduced
motion. Browser previews use `MockTranscriptionProvider`; native bundles still use their adapters.

`npm run test:design-gates` runs the pinned XIAS objective gates against the same harness: light and
dark states, axe, responsive overflow from 280px, mobile-first base layout, focus trap, keyboard,
reduced motion, slop tells, native-select lint, and emoji/banned-dash lint. Every render gate is run
with `DS_REQUIRE_BROWSER=1`, so a missing browser fails instead of silently passing. The kit's
`accuracy_report.mjs` audits the kit's own examples, not this app, so it is not part of our gate.

The generated harness is ignored by git. Reports and traces are written to `playwright-report/` and
`test-results/` on failure. CI run `46234816450` passed all unit tests, typechecks, web builds,
Playwright/axe tests and XIAS design gates.

## Verified CI artifacts

| Artifact | Run | Bytes | SHA-256 |
|---|---|---:|---|
| `Transcriptor_0.1.0_x64-setup.exe` | `46234817604` | 73,803,317 | `f785f3bff45e4e0f6dcfb0f72acf3a8605871a281753df12b2420dbc3fd65ab2` |
| `app-release.apk` | `46233251192` | 14,108,526 | `e1b9696628faebdde3de4e074eaa1cd399aa966c8d28f554e0ec81a334fb290e` |
| `app-release.aab` | `46233251192` | 12,023,664 | `d33560e89acee825c454ba11ef8cbeae16e13f04f166c5f16dadc0a295ea79d1` |

The Windows installer check extracts the NSIS archive and verifies the bundled FFmpeg binaries and
LGPL license against the digests in `THIRD_PARTY_NOTICES.md`. The APK verifies with v1/v2 signatures
and reports package `com.transcriptor.app`, `versionName=0.1.0`, `minSdk=23`, `targetSdk=35`.

## GitHub Actions

- `ci.yml` — tests, typecheck, web builds, and browser/axe/responsive checks on every PR/push.
- `build.yml` — manual dispatch; uploads `.exe` and `.apk`/`.aab` as artifacts.
- `release.yml` — tag `v*`; creates/reuses a draft release and uploads both artifacts.

See [CI-PLAN.md](CI-PLAN.md) for the full workflow contract, required secrets, and repo variables.

## Environment check (bootstrap host)

- git: present
- node/npm: present (Node 26 available; project pins 22)
- python3: present
- java: present (21)
- rust/cargo: missing
- android SDK/NDK: missing
- ffmpeg: downloadable in CI, not installed locally
