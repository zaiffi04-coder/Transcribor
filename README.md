# Transcriptor

Free, local, no-API video/audio transcription app.

- **PC**: Windows `.exe` via **Tauri v2** (Rust backend + React UI)
- **Android**: `.apk` via **Capacitor** (React UI + native transcription plugin)
- **Core engine**: local `whisper.cpp` / Whisper models, FFmpeg audio extraction, no cloud API required

> Status: **UI/contract complete, native engine pending**. Shared packages, the accessible React
> workspace, both provider adapters, and CI/release workflows are implemented. Whisper inference and
> audio decoding are explicit native stubs that report clear errors instead of faking transcripts.
> Platform builds require toolchains not present in this environment.

## Goals

- Transcribe **video and audio files** into text locally.
- Export **TXT, SRT, VTT, JSON**.
- Work **offline** after model download.
- **No API keys, no per-minute cost, no upload required**.
- Share UI and transcription workflow across desktop and mobile where practical.

## Reference repos analyzed

| Repo | What we learned | Caution |
|---|---|---|
| [SubLyter](https://github.com/yusibov2026-hue/SubLyter) | Chunked extraction pipeline, WAV normalization, offline ONNX Whisper UX, model download/delete, progress/cancel, subtitle export/history concepts | No clear license metadata; use for understanding, not code copying |
| [ClipCaptions](https://github.com/controlclips/ClipCaptions) | Native whisper.cpp JNI pattern, model tiering, VAD/language detection, speed budgeting, preloading, cancellation | GPL-3.0; do not copy code into this project unless license compatibility is intentionally handled |

See [docs/REFERENCE-ANALYSIS.md](docs/REFERENCE-ANALYSIS.md).

## Planned architecture

```text
apps/
  desktop/                 # Tauri v2 app (Windows target primary)
    src-tauri/             # Rust shell, config, capabilities, icons
  mobile/                  # Capacitor Android shell
    android/               # Committed Gradle/Capacitor platform project
packages/
  ui/                      # Shared React UI components
  core/                    # Shared domain types, formatters, chunk logic
  transcription-contract/  # Platform-agnostic transcription interface
.github/workflows/         # CI + reusable desktop/Android builds + release
docs/
  ...
```

The native transcription plugin will live in the platform adapters (`apps/desktop/src-tauri` and
`apps/mobile/android`), not in a separate `native/` directory.

## Key product decisions

- **Local-only by default**. No speech-to-text API.
- **Whisper/whisper.cpp family** for offline transcription.
- **16 kHz mono PCM/WAV** as internal transcription format.
- **Chunk long media** with overlap; merge segments with timestamp offsets.
- **Small models first** on mobile (`tiny/base/small` quantized).
- **User-visible long-task controls**: model download, extraction, transcribe, cancel, export.

## Build targets

### Desktop (Tauri)
Requires: Rust toolchain, Node.js, Tauri prerequisites, FFmpeg/whisper runtime strategy.

```bash
npm ci
npm run tauri:build -- --bundles nsis
```

Output: `apps/desktop/src-tauri/target/release/bundle/nsis/*.exe`.

### Android (Capacitor)
Requires: Node.js, Android Studio/SDK/NDK, JDK 21, Gradle 8.11.1, native whisper.cpp build.

```bash
npm ci
npm run build:mobile
npm run cap:sync
cd apps/mobile/android
./gradlew assembleRelease bundleRelease
```

Output: `apps/mobile/android/app/build/outputs/apk/release/*.apk` and
`apps/mobile/android/app/build/outputs/bundle/release/*.aab`.

### GitHub Actions
The same outputs are produced in CI without local toolchains:

- `ci.yml` — PR/push checks: tests, typecheck, web builds.
- `build.yml` — manual dispatch; uploads `.exe` and `.apk`/`.aab` artifacts.
- `release.yml` — tag `v*`; creates/reuses one draft Release with both artifacts.

See [docs/CI-PLAN.md](docs/CI-PLAN.md) for required secrets/variables.

## Documentation

- [PLAN.md](docs/PLAN.md) - execution plan and milestones
- [UIUX-ANALYSIS.md](docs/UIUX-ANALYSIS.md) - UI/UX audit, design direction, and component plan
- [DESIGN.md](docs/DESIGN.md) - implemented "Quiet Signal" tokens, components, states, a11y contract
- [CI-PLAN.md](docs/CI-PLAN.md) - GitHub Actions plan for Windows `.exe` and Android `.apk`
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) - system design
- [RULES.md](docs/RULES.md) - engineering rules
- [CONTRIBUTING.md](docs/CONTRIBUTING.md) - workflow and conventions
- [REFERENCE-ANALYSIS.md](docs/REFERENCE-ANALYSIS.md) - notes from reference repos
- [SECURITY-PRIVACY.md](docs/SECURITY-PRIVACY.md) - local-first/privacy constraints
- [TASKS.md](docs/TASKS.md) - backlog

## License

MIT (see [LICENSE](LICENSE)). Reference repositories were analyzed clean-room; no GPL or
unclear-license code was copied. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
