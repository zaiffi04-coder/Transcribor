# Mobile App (Capacitor Android)

Stack: **Capacitor v7 + React + Vite + TypeScript + Java/Gradle**.

## Current state

The shell, adapter, and native Android platform are committed:

- `src/main.tsx` — mounts `@transcriptor/ui` with `CapacitorTranscriptionProvider`.
- `src/transcription-plugin.ts` — typed Capacitor plugin wrapper.
- `src/provider.ts` — shared provider contract implementation.
- `android/app/src/main/java/com/transcriptor/app/` — `TranscriptionPlugin` (SAF pick/save, job
  registry, cancellation, progress events, model storage) and the dataSync foreground service.
- `android/app/src/main/cpp/` — JNI/CMake bridge to pinned whisper.cpp with the 16 kHz mono PCM16
  WAV contract.
- `android/` — generated Capacitor platform project (Gradle 8.11.1, compileSdk 35).

MediaCodec decoding and local whisper.cpp JNI inference are implemented with cancellable chunk
progress; failures report explicit error codes and never produce fake transcripts. See
`docs/TASKS.md`.

## Development

From the repository root:

```bash
npm ci
npm run dev:mobile
```

## Production build

```bash
npm run build:mobile
npm run cap:sync
cd apps/mobile/android
./gradlew assembleRelease bundleRelease
```

Outputs:

- `android/app/build/outputs/apk/release/*.apk`
- `android/app/build/outputs/bundle/release/*.aab`

GitHub Actions uses the same flow via `.github/workflows/_build-android.yml`.

## Signing

`android/app/build.gradle` applies `signingConfigs.release` only when all four variables are set:

- `ANDROID_KEYSTORE_FILE`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

In CI these come from the corresponding GitHub secrets. Without them the build is unsigned.

## Prerequisites

- Node.js 22 (root `.nvmrc`)
- JDK 21
- Android SDK platform 35, build-tools 35.0.0
- NDK 27.2.12479018 and CMake 3.22.1 (needed once JNI is added)
