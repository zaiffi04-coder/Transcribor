# Engineering Rules

## Product rules

1. **Local-first, no API required.** Transcription must work offline after model install. No cloud STT API in core flow.
2. **Free core.** No paid API dependency for basic transcription/export.
3. **User control.** User chooses file/model/export location; long jobs show progress and can be cancelled.
4. **Honest performance.** Mobile/local CPU transcription can be slow; expose model size/speed tradeoffs.

## Legal / clean-room rules

1. **Do not copy code** from reference repos, especially GPL-licensed ClipCaptions.
2. Use references for ideas: chunking, VAD, model tiers, progress UX, cancellation.
3. Keep third-party licenses in `THIRD_PARTY_NOTICES.md` when dependencies/assets are added.
4. Prefer MIT/Apache/BSD-compatible dependencies for core.

## Architecture rules

1. **Shared contract first.** Desktop and Android implement the same transcription interface.
2. **Heavy work off UI thread.** Audio decode/inference in Rust/native threads/workers.
3. **No giant blobs in WebView.** Pass file paths/handles, not base64 audio/video.
4. **Chunked processing.** Long media must be chunked; never assume whole file fits memory.
5. **Deterministic exports.** SRT/VTT/JSON/TXT formatters must have tests.

## Audio/transcription rules

1. Normalize to **16 kHz, mono, PCM16 WAV** before Whisper inference unless engine supports equivalent direct input.
2. Use overlap for chunk boundaries; merge/dedupe deterministically.
3. Preserve timestamps as source-of-truth in milliseconds internally.
4. Filter obvious hallucinations cautiously; never silently drop large user content.
5. Default models: `tiny`/`base`/`small` quantized; warn before large models on mobile.

## UX rules

1. Show phases: probing, extracting, transcribing, merging, exporting.
2. Show percent and current chunk/total where available.
3. Save partial state where feasible; at minimum clean up temp files on cancel/failure.
4. Make exports obvious: TXT, SRT, VTT, JSON.
5. Accessibility: keyboard/focus on desktop, large touch targets on mobile.

## Security/privacy rules

1. No network calls for transcription.
2. Model downloads only via explicit user action and trusted URLs with checksum verification.
3. Do not log raw transcripts in production logs.
4. Store keys/secrets never; there should be no API keys in local-only mode.
5. Use app-private storage for temp/model files; user-selected locations for exports.

## Code quality rules

1. TypeScript strict mode.
2. Rust clippy clean for desktop backend.
3. Kotlin lint/detekt or Android lint clean for plugin.
4. Small modules, clear names, no dead code.
5. Tests for formatters, chunk merging, timestamp math, and job state transitions.
