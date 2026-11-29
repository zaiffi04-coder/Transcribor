# Reference Analysis

This document captures implementation ideas from reference repos. **No code was copied.** ClipCaptions is GPL-3.0; SubLyter has no clear license metadata in the GitHub API snapshot.

## 1) SubLyter (`yusibov2026-hue/SubLyter`)

### Observed

- Android app (`com.fromsub.app`, minSdk 24, targetSdk 34, Kotlin + Jetpack Compose).
- Heavy WebView architecture: native layer handles extraction/playback; JS handles studio/pipeline/UI.
- Native extraction: `AudioChunkExtractor.kt`, `WavChunkWriter.kt`, `StreamAudioCaptureSink.kt`.
- Local Whisper in JS: `app/src/main/assets/js/local-whisper.js` uses `@huggingface/transformers` from CDN, WASM device, model download progress, cache, idle dispose.
- Local model registry: `onnx-community/whisper-base` (~76MB q8), `onnx-community/whisper-small` (~245MB mixed dtype).
- Pipeline: `audio-pipeline.js` includes chunked processing, batch/progressive modes, translation, cue building, cancellation.
- Has cloud features too (Groq/Gemini), so not a pure local-only reference.

### Useful patterns

- **Model UX**: show size, download progress, downloaded state, delete.
- **Chunk lifecycle**: create, process, publish partial results, cleanup.
- **WAV normalization**: decode/resample to 16kHz mono Float32 for model.
- **Session isolation**: chunk naming with session IDs to avoid stale reuse.
- **Cancellation**: abort controller + native cancel + cache cleanup.

### Avoid/caution

- WebView+WASM Whisper may be memory-heavy on low-end mobile.
- CDN model/runtime dependency conflicts with strict offline-first unless bundled.
- No clear license - do not reuse code/assets.

## 2) ClipCaptions (`controlclips/ClipCaptions`)

### Observed

- Android app (`com.clipcaptions.app`, minSdk 29, targetSdk 35, Kotlin).
- Local whisper.cpp via JNI/CMake. Two native libs: standard and fast (`clipwhisper_fast`) for ARMv8.2+ dotprod/fp16.
- `WhisperLib.kt`: JNI methods for init/free, transcribe, language detection, VAD, cancel, speech-only.
- `WhisperModels.kt`: ggml models (`tiny-q5_1`, `base-q5_1`, `small-q5_1`), Silero VAD; device-tier plan selection.
- `WhisperEngine.kt`: preload, warm-up, timing tests, step down on slow devices, audio context 768 (~15s window) for speed.
- Also includes Vosk fallback, translation (Mozilla/ML Kit), live caption overlay - broader than file transcription.

### Useful patterns

- **Native whisper.cpp integration** is the right performance direction for Android/Desktop native.
- **Model tiering by device capability** (RAM/cores/CPU features).
- **Warmup and speed budgeting** - measure real device performance, adapt model.
- **VAD / speech-only extraction** can reduce hallucinations and wasted compute.
- **Cancel at native layer** - essential for responsive UX.
- **Quantized ggml models** - practical for mobile.

### Avoid/caution

- GPL-3.0 license. Clean-room reimplementation only.
- Live-caption product decisions (overlay, real-time latency) differ from file transcription; do not overfit.

## 3) Implications for Transcriptor

| Area | Decision |
|---|---|
| Desktop engine | Rust + whisper-rs/whisper.cpp subprocess/binding; FFmpeg for extraction |
| Android engine | Kotlin Capacitor plugin + whisper.cpp JNI; MediaCodec first for extraction |
| Shared UI | React + TypeScript; same screens/components |
| Data contract | Shared TS types + event model; native adapters emit same events |
| Model strategy | Start with tiny/base/small quantized ggml/gguf as supported by chosen runtime |
| Audio format | 16kHz mono PCM16 WAV internal |
| Chunking | 30s default, 2-5s overlap; merge by timestamp + text overlap heuristics |
| Exports | TXT/SRT/VTT/JSON from shared formatter |
| Offline | All inference local; model download optional but explicit; bundle/runtime cached locally |

## 4) External technical references (to consult during implementation)

- whisper.cpp: https://github.com/ggml-org/whisper.cpp
- whisper-rs: https://codeberg.org/tazz4843/whisper-rs
- Tauri v2: https://v2.tauri.app/
- Capacitor: https://capacitorjs.com/docs
- Android MediaExtractor/MediaCodec: https://developer.android.com/reference/android/media/MediaExtractor
