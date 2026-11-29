# Tasks

## Now — shared UI & contract

- [x] Create repo structure and professional docs.
- [x] Initialize monorepo package manager/workspaces.
- [x] Add `packages/core` with types and exporters (TXT/SRT/VTT/JSON).
- [x] Add tests for exporters and timestamp formatting (10 core tests passing).
- [x] Create basic React UI shell with mock transcription provider.
- [x] Define Tauri command/API contract (`TranscriptionProvider`).
- [x] Define Capacitor plugin contract.
- [x] Analyze UI/UX and write `docs/UIUX-ANALYSIS.md`.
- [x] Write `docs/DESIGN.md` with tokens, type, spacing, motion, and anti-slop rules.
- [x] Extend contract with `pickMedia()`, `saveExport()`, `getJob()`, `capabilities()`, and richer progress detail.
- [x] Refactor `App.tsx` into all 11 components defined in `docs/DESIGN.md` §4.
- [x] Add model download/delete UI with progress; hide unsupported capabilities via capability flags.
- [x] Fix start/export/cancel error handling and terminal-state button logic.
- [x] Add `role="progressbar"`, `aria-live` status, visible focus, 44px touch targets, reduced motion.
- [x] Add language selector (auto + manual) and remove hardcoded `'auto'`.
- [x] Remove `mediaPath` from default JSON export (privacy).
- [x] Add UI helper tests (6 tests: edit/merge/split, timestamp, error redaction).
- [x] Add UI smoke/accessibility tests at 1440/1024/768/390 (browser + axe-core).

## UI/UX quality gates

- [x] Validate semantic color tokens for WCAG AA contrast (4.5:1 text, 3:1 UI) with XIAS gates.
- [x] Keyboard pass in a browser: listbox, modal focus trap, start/cancel/export mock job, dismiss error.
- [x] Browser mobile pass: 280px to 1440px, no horizontal scroll, no hover-only actions.
- [ ] Device pass: safe areas and real touch behavior on Android.
- [x] Implement the visual direction from the installed skills (Quiet Signal, no slop patterns).
- [ ] Golden-file/visual regression fixtures for primary and error states.

## CI / release (GitHub Actions — see `docs/CI-PLAN.md`)

- [x] Push repository to GitHub (`master` at `zaiffi04-coder/Transcribor`).
- [ ] Configure branch protection.
- [x] Scaffold real Tauri `apps/desktop/src-tauri` and Capacitor `apps/mobile/android` projects.
- [x] Add `.nvmrc`, `package-lock.json`, and stable build scripts (`build`, `tauri:build`, `cap:sync`).
- [x] Add `ci.yml` (tests, typecheck, web build, Playwright/axe and XIAS gates — no secrets, no native builds).
- [x] Add reusable `_build-desktop.yml` (windows-latest, Rust tests, pinned SHA256-checked FFmpeg sidecars, NSIS `.exe`).
- [x] Add reusable `_build-android.yml` (ubuntu-latest, JDK 21, SDK 35/NDK/CMake, optional signed APK + AAB).
- [x] Add `build.yml` manual dispatch producing downloadable artifacts only.
- [x] Add `release.yml` on `v*` tags creating/reusing one draft Release with both artifacts.
- [x] Add version guard: tag must match `tauri.conf.json`, Capacitor `package.json`, and Android `versionName`.
- [x] Wire `apksigner verify --print-certs` for signed Android builds.
- [x] Optional publish job with `release-approval` environment, gated by `PUBLISH_RELEASES=true`.
- [ ] Add GitHub secrets/variables: Android keystore/alias/passwords, optional Windows signing/updater key. FFmpeg is pinned in the workflow.
- [x] Verify Android artifact signatures and package metadata in CI: `apksigner` and `aapt2` passed with the debug-key fallback (run `46233251192`).
- [x] Verify Windows installer bundles pinned FFmpeg/ffprobe and LGPL license by extracted SHA-256 (run `46234817604`).
- [ ] Verify produced `.exe` and `.apk` on real machines/devices.

## Repo hygiene / blockers (full-repo sweep)

- [x] Add `packages/ui/src/index.ts` barrel and export all public UI pieces.
- [x] Select MIT license and update `THIRD_PARTY_NOTICES.md`.
- [x] Add `.gitignore` exceptions for test fixtures (`*.srt`, `*.vtt`, `*.wav`, sample media).
- [x] Scaffold actual `apps/desktop` and `apps/mobile` packages; make `dev:*` scripts runnable.
- [x] Fix stale commands in `CONTRIBUTING.md` / `BUILDING.md` to match `package.json`.
- [x] Implement diagnostic redaction and remove `mediaPath` from default JSON export.
- [x] Fix TypeScript configs (`allowImportingTsExtensions`, bundler settings) and verify web builds locally.
- [x] Update `package-lock.json` after adding Tauri JS dependencies.

## Desktop adapter (Tauri v2)

- [x] Rust command surface: `list_models`, `download_model`, `delete_model`, `probe_media`, `extract_audio`, `start_job`, `cancel_job`, `export_transcript`, `get_job`, `get_transcript`.
- [x] Phased progress events with `detail`, `chunkIndex`, `chunkTotal`, `etaMs`.
- [x] Cancellation flags, terminal-state guard, RAII temp-directory cleanup.
- [x] Native file pick/save via `@tauri-apps/plugin-dialog`; no audio blobs through the bridge.
- [x] Model storage, `.part` downloads with cleanup, exact size + SHA-256 verification, unified `.bin` catalog.
- [x] Wire `TauriTranscriptionProvider` into `apps/desktop/src/main.tsx`.
- [x] Pin `whisper-rs 0.16.0` / `whisper-rs-sys 0.15.0` and implement `WhisperEngine`: 30 s windows,
  1 s overlap, abort callback, real `etaMs`, partial events and Rust merge tests.
- [x] Pin LGPL FFmpeg/ffprobe zip by SHA-256, bundle Tauri `externalBin` sidecars and license.
- [x] Pin and locally verify SHA-256 digests/sizes for all three model catalog entries.
- [x] Windows `.exe` build via CI (`build.yml` target `desktop`; verified in run `46234817604`).
- [ ] Windows `.exe` smoke test on a real machine.

## Android adapter (Capacitor 7)

- [x] Create Capacitor plugin `TranscriptionPlugin` with the full command surface.
- [x] SAF `OpenDocument` media picker; copy into app cache and return `{ path, name }` only.
- [x] SAF `CreateDocument` save-export destination.
- [x] In-memory job registry with cancellation, phased progress, partials, and temp cleanup.
- [x] Model metadata/install/delete under app-private `models/` (pinned source/digest required).
- [x] Foreground service + notification channel for long jobs.
- [x] JNI/CMake stub that reported `ENGINE_NOT_CONFIGURED` instead of faking output.
- [x] Wire `CapacitorTranscriptionProvider` into `apps/mobile/src/main.tsx`.
- [x] Pin whisper.cpp `v1.9.6` submodule and implement JNI inference with small quantized models,
  per-job cancellation, path-only input and absolute-time segment JSON.
- [x] Implement MediaCodec/MediaExtractor decoding to 16 kHz mono PCM16 WAV with streamed writes.
- [x] APK/AAB build via CI (`build.yml` target `android`; debug-key signed until release keystore secrets are set).
- [ ] APK/AAB device smoke test.

## Quality

- [x] Unit tests for chunk merge/dedupe.
- [x] Golden-file tests for SRT/VTT formatting.
- [x] UI helper tests for edit/merge/split, timestamps, and error redaction.
- [x] License audit / `THIRD_PARTY_NOTICES.md`.
- [x] CI workflow and all five TypeScript packages/apps typecheck in a symlink-capable install.
- [ ] Integration test with short sample audio on real desktop/Android engines (fresh native build + device pass pending).
