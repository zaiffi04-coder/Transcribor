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

## GitHub Actions

- `ci.yml` — tests, typecheck, and web builds on every PR/push.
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
