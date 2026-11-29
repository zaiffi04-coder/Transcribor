# Security & Privacy

## Core promise

Transcriptor is **local-first**. Video/audio transcription happens on-device. No speech-to-text cloud API is required.

## Data handling

- **Media files**: read locally; never uploaded for transcription.
- **Transcripts**: stored only where user saves/exports or in app-private job cache if enabled.
- **Temp audio chunks**: app-private temp/cache; deleted after job completion/cancel/failure where possible.
- **Models**: downloaded by explicit user action from pinned HTTPS URLs; stored in an app-private
  model directory; installed only after exact byte-size and SHA-256 verification.

## Network policy

Allowed (explicit user action):
- Download model files from configured trusted sources.
- Check app updates (future, opt-in).

Not allowed in core:
- Upload audio/video for transcription.
- Send transcript text to third-party APIs.
- Background telemetry/analytics by default.

## Logging

- Log job IDs, phases, timings, errors, and non-sensitive file metadata.
- Do not log full transcript text, raw audio, API keys (none should exist), or unnecessary absolute user paths in release builds.
- Provide user-visible "Copy diagnostics" with redaction.

## Permissions

### Android
- File access only as needed (SAF/MediaStore preferred).
- Foreground service notification for long transcription jobs.
- No microphone permission required for MVP file transcription.

### Desktop
- File system access limited to user-selected files and app data dirs.

## Supply chain

- Pin dependency versions and native source revisions (see `THIRD_PARTY_NOTICES.md`).
- Verify model byte sizes and SHA-256 digests before install.
- Android builds the pinned `v1.9.6` whisper.cpp submodule; desktop uses pinned `whisper-rs`
  crate versions; Windows FFmpeg sidecars are checksum-verified in CI.
- Review native dependencies for license compatibility.
