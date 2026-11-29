# Agent Instructions (Transcriptor)

## Mission

Build **Transcriptor**: a free, local, no-API transcription app.
- **Desktop**: Windows `.exe` via Tauri v2.
- **Android**: `.apk` via Capacitor.
- **UI**: React + TypeScript.
- **Engine**: local Whisper/whisper.cpp; no cloud STT.

## Read first

- `docs/PLAN.md` - milestones and scope
- `docs/ARCHITECTURE.md` - system design/contracts
- `docs/RULES.md` - hard rules
- `docs/REFERENCE-ANALYSIS.md` - what to learn from SubLyter/ClipCaptions
- `docs/TASKS.md` - current backlog

## Non-negotiables

1. **No cloud transcription API** in core path.
2. **No GPL code copying**. ClipCaptions is GPL-3.0 - clean-room only.
3. **SubLyter has unclear license** - do not copy code/assets.
4. **No secrets/API keys** committed.
5. **Long tasks must be cancellable** and report progress.
6. **No large audio blobs through WebView bridge**; use file paths/handles.
7. **Normalize audio to 16kHz mono PCM16 WAV** before Whisper inference unless runtime handles equivalent safely.
8. **Temp files cleaned up** on success/cancel/failure.

## Implementation priorities

1. Shared core (`packages/core`): types, exporters, chunk merge, tests.
2. Shared contract (`packages/transcription-contract`): provider interface/events.
3. React UI shell with mock provider.
4. Tauri desktop adapter (Rust): probe/extract/transcribe/export.
5. Capacitor Android adapter (Kotlin/JNI): same contract.

## Quality bar

- TypeScript strict.
- Tests for formatters, timestamp math, chunk merge.
- Clear errors; no silent failures.
- Progress phases: probing/extracting/transcribing/merging/exporting.
- Default to small/quantized models on mobile.

## When environment lacks toolchains

Document blockers in `docs/BUILDING.md` and continue with portable code/tests/docs. Do not fake builds.
