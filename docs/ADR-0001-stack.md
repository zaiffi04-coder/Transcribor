# ADR-0001: Stack Selection

## Status
Accepted (bootstrap)

## Context
We need a free, local, no-API transcriptor that targets **Windows .exe** and **Android APK**. The user requested Tauri for PC and Capacitor for Android, with React as a possible shared UI.

## Decision
- **UI**: React + Vite + TypeScript.
- **Desktop shell**: Tauri v2.
- **Android shell**: Capacitor.
- **Transcription engine**: local Whisper family (whisper.cpp/whisper-rs on desktop, whisper.cpp JNI on Android).
- **Audio normalization**: FFmpeg/MediaCodec to 16kHz mono PCM16 WAV.
- **Shared logic**: TypeScript core package for types, chunk merge, and export formatters.

## Consequences
### Positive
- Shared React UI and business logic across both targets.
- Tauri gives a native Windows executable path with Rust backend.
- Capacitor gives Android packaging path for web UI.
- No cloud STT/API cost.

### Negative
- Native transcription implementation is duplicated per platform (Rust vs Kotlin/JNI).
- Mobile local inference can be slow and memory intensive.
- Toolchain setup is heavy (Rust, Android SDK/NDK, FFmpeg/whisper native builds).

## Alternatives considered
- **Flutter + native whisper.cpp**: good cross-platform UI, but user asked about React/Tauri/Capacitor split.
- **Tauri v2 for both desktop and Android**: would reduce native duplication, but Tauri Android maturity and user preference need evaluation.
- **Electron + Capacitor**: Electron desktop is heavier; worse fit for lightweight exe goal.
