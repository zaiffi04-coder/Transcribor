# Plan

## Objective

Build a professional, free, local, no-API transcriptor with:

- Windows desktop executable (Tauri v2)
- Android APK (Capacitor)
- Shared React UI
- Local Whisper-based transcription pipeline

## Constraints discovered

- Environment: Android/Linux ARM64, limited disk (~2.9 GB free at bootstrap).
- Available: Python 3.12, Node/npm, Java 21, git.
- Missing: Rust/cargo/rustc, Android SDK/NDK, ffmpeg, whisper runtime/libs.
- Implication: scaffold and implement portable/UI/core logic now; platform-native builds require installing toolchains on a suitable dev machine/CI.

## Milestones

### M0 - Discovery & foundation (done in scaffold)
- [x] Analyze reference repos (SubLyter, ClipCaptions).
- [x] Choose stack direction: React UI, Tauri desktop, Capacitor Android.
- [x] Write plan/rules/architecture/tasks.
- [x] Create repository structure.

### M1 - Shared domain & UI shell (implementation and browser verification complete)
- [x] Define transcription contract (`TranscriptionProvider` interface).
- [x] Implement shared types: media file, model, job, segment, word, export formats.
- [x] Implement TXT/SRT/VTT/JSON exporters in shared core.
- [x] Add mock provider for UI development.
- [x] Analyze current UI/UX and define design direction (`docs/UIUX-ANALYSIS.md`).
- [x] Write `docs/DESIGN.md`: primitive→semantic→component tokens, light/dark, motion, type, spacing.
- [x] Refactor `packages/ui/src/App.tsx` into the 11 components defined in `docs/DESIGN.md` §4.
- [x] Add native file picking/model install to the provider contract and UI (remove `File.path` fallback).
- [x] Implement accessible phased progress, partial results, correct cancel/error/empty states.
- [x] Add language selector and native export destination flow.
- [x] Add UI smoke + accessibility tests at 1440/1024/768/390 (Playwright, axe-core and XIAS gates pass in CI).

### M2 - Desktop MVP (Tauri)
- [x] Initialize Tauri v2 app shell with React+Vite+TS.
- [x] Rust commands: `probe_media` and `extract_audio` to 16 kHz mono PCM16 WAV (require an ffmpeg sidecar; explicit error when absent).
- [x] Pin/provision the ffmpeg/ffprobe sidecar so extraction works out of the box (LGPL build, verified zip SHA-256, Tauri `externalBin`).
- [x] Integrate pinned local Whisper inference via `whisper-rs 0.16.0` / `whisper-rs-sys 0.15.0` with chunking, overlap merge and abort-aware cancellation.
- [x] Stream phased progress events with chunk/ETA detail to the frontend.
- [x] Export transcripts and save to a user-selected location via native dialog.
- [x] Cancellation + RAII temporary-file cleanup.
- [x] Package Windows `.exe` via CI (`build.yml` target `desktop` or `both`).
- [ ] Smoke-test Windows `.exe` on a real machine.

### M3 - Android MVP (Capacitor)
- [x] Initialize Capacitor app shell with same React UI and committed Android platform.
- [x] Create Capacitor plugin `TranscriptionPlugin` with all contract methods and typed TS wrapper.
- [x] Native Android: decode audio from video using MediaCodec/MediaExtractor to 16 kHz mono PCM16 WAV.
- [x] Native Android: run pinned whisper.cpp via JNI/NDK (small quantized models) with cancellable chunk inference.
- [x] SAF/file picking (no `File.path` assumption), foreground service + notification for long jobs.
- [x] Cancellation + temporary-file cleanup and structured errors.
- [x] Package APK/AAB via CI (`build.yml` target `android` or `both`; debug-key signed until release keystore secrets are set).
- [ ] Smoke-test APK/AAB on a real device.

### M4 - Quality & productization
- [x] Model manager UI: download, progress, delete, storage usage, pinned HTTPS sources with byte-size and SHA-256 verification.
- [x] Cancellation with guard/acknowledgement and temp cleanup (resume/checkpointing still pending).
- [x] Language selection/auto-detect.
- [x] Basic transcript editor (fix text, search, copy, merge/split segments).
- [x] Tests: 16 unit tests pass; browser UI smoke, axe and XIAS gates pass in CI; sample-audio integration still pending.
- [x] CI checks: tests, typecheck, web build, browser/axe and XIAS design gates (see `docs/CI-PLAN.md`).
- [x] GitHub Actions: `ci.yml`, reusable desktop/Android builds, manual build and tag-triggered draft release.
- [ ] CI secrets/variables: Android signing keystore, optional Windows signing/updater key (FFmpeg is pinned in the workflow).
- [x] Select MIT license; GitHub remote configured and `master` pushed.

## MVP scope

**Must have**
- Pick local video/audio file.
- Select local Whisper model (tiny/base/small).
- Transcribe offline.
- Show progress and allow cancel.
- Export TXT and SRT.

**Should have**
- VTT/JSON export.
- Language select + auto-detect.
- Segment timestamps.
- Model download manager.

**Later**
- Speaker diarization.
- Translation.
- Live microphone capture.
- Subtitle burn-in.
- GPU acceleration.

## Risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Whisper on mobile is slow | Poor UX | Small quantized models, chunking, clear ETA, background processing |
| FFmpeg packaging complexity | Build/install pain | Desktop sidecar/static strategy; Android MediaCodec first, FFmpeg fallback |
| Large model files | Storage issues | Model manager, size display, deletion, tiny/base defaults |
| GPL code contamination from references | Legal risk | Do not copy ClipCaptions/SubLyter code; clean-room implementation |
| Tauri+Capacitor split duplicates native work | Higher maintenance | Shared contract/types/UI; isolate platform adapters |
| Android background limits | Job killed | Foreground service, checkpoints, resume |
