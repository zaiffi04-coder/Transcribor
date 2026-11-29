# Building

This repository was bootstrapped in a constrained mobile environment. The shared packages, the
refactored React workspace, both provider adapters, the Tauri Rust shell, and the Capacitor Android
platform are present. Whisper inference and audio decoding are intentionally unconfigured native
stubs; platform toolchains are also absent here. Use a full dev machine or GitHub Actions for
platform builds.

## Prerequisites

| Component | Desktop | Android | Notes |
|---|---|---|---|
| Node.js 22 | yes | yes | See root `.nvmrc` |
| Rust stable + cargo | yes | no | Tauri backend |
| Tauri CLI/prereqs | yes | no | Windows build deps |
| JDK 21 | no | yes | Capacitor 7 / Gradle 8.11.1 |
| Android SDK 35 + NDK/CMake | no | yes | APK/JNI build |
| ffmpeg/ffprobe | optional | optional | Desktop extraction; Android uses MediaCodec first |
| whisper.cpp / whisper-rs | pending | pending | Local inference |

## Bootstrap

```bash
cd Transcriptor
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

```bash
npm run dev:desktop
npm run tauri:build -- --bundles nsis
```

Output: `apps/desktop/src-tauri/target/release/bundle/nsis/*.exe`.

## Android

```bash
npm run build:mobile
npm run cap:sync
cd apps/mobile/android
chmod +x ./gradlew
./gradlew assembleRelease bundleRelease
```

Outputs: `apps/mobile/android/app/build/outputs/apk/release/*.apk` and
`apps/mobile/android/app/build/outputs/bundle/release/*.aab`.

When `ANDROID_KEYSTORE_*` secrets are not supplied, Gradle signs these outputs with the default
debug key so the APK is installable. That fallback is not valid for Play Store upload.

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
`test-results/` on failure. CI run `46228973715` passed all unit tests, typechecks, web builds,
Playwright/axe tests and XIAS design gates.

The XIAS `accuracy_report.mjs` audits the kit's own example sites and component harnesses, not
Transcriptor, so it is deliberately not a CI gate. Only the gates that can point at our harness are
used here.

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
- ffmpeg: missing
