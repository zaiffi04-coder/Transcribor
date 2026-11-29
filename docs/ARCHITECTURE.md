# Architecture

## Overview

Transcriptor uses a **shared React UI** with **platform-specific local transcription adapters**.

```text
┌──────────────────────────────────────────────────────────────┐
│                        React UI (shared)                      │
│  File picker | Model picker | Progress | Transcript | Export  │
└───────────────────────────────┬──────────────────────────────┘
                                │ Transcription contract
                ┌───────────────┴───────────────┐
                │                               │
┌───────────────▼───────────────┐   ┌──────────▼──────────────┐
│      Tauri Desktop Adapter     │   │   Capacitor Android Adpt │
│  Rust commands/events          │   │  Plugin + Kotlin/JNI     │
│  ffmpeg + whisper.cpp/rs       │   │  MediaCodec + whisper.cpp│
└───────────────┬───────────────┘   └──────────▼──────────────┘
                │                               │
        Local files/models               Local files/models
```

## Why this split

- **React** gives reusable UI across desktop and Android shells.
- **Tauri** is a good Windows `.exe` path with Rust backend for native audio/ML work.
- **Capacitor** gives Android packaging for the same web UI, but local Whisper on Android needs a native plugin.
- The split means **UI reuse is high, transcription engine reuse is partial**. Shared logic should live in TypeScript core packages; heavy inference stays native.

## Modules

### `packages/core`
Pure TypeScript domain logic:
- Types: `MediaSource`, `TranscriptionJob`, `ModelInfo`, `Segment`, `Word`, `Transcript`.
- Formatters: SRT/VTT/JSON/TXT.
- Chunk merge: overlap dedupe, timestamp offset, ordering.
- Validation: file/model/job state.

### `packages/transcription-contract`
Interface implemented by desktop and mobile adapters:

```ts
interface TranscriptionProvider {
  readonly id: 'desktop-tauri' | 'android-capacitor' | 'mock';
  capabilities(): ProviderCapabilities;

  listModels(): Promise<ModelInfo[]>;
  downloadModel?(id: string, onProgress: (percent: number, detail?: string) => void): Promise<void>;
  deleteModel?(id: string): Promise<void>;

  pickMedia?(): Promise<PickedMedia>;           // native path/handle, never a blob
  startJob(req: TranscriptionRequest, onEvent: (e: JobEvent) => void): Promise<{ jobId: string }>;
  cancelJob(jobId: string): Promise<void>;
  getJob?(jobId: string): Promise<JobSnapshot | null>;
  getTranscript?(jobId: string): Promise<Transcript | null>;

  exportTranscript(jobId: string, format: ExportFormat): Promise<ExportResult>;
  saveExport?(jobId: string, format: ExportFormat, suggestedName: string): Promise<{ path: string }>;
}
```

Implementations: `packages/ui/src/mock-provider.ts` (demo), `apps/desktop/src/provider.ts`
(Tauri commands + events), `apps/mobile/src/provider.ts` (Capacitor plugin wrapper). Both native
providers are wired into their app entry point. Desktop uses pinned `whisper-rs`; Android uses the
pinned `whisper.cpp` submodule through JNI. Missing models/extractors/inference still fail with
explicit codes (`MODEL_NOT_INSTALLED`, `EXTRACTION_FAILED`, `INFERENCE_FAILED`) instead of faking output.

### `apps/desktop` (Tauri)
- Frontend: React + Vite + TS.
- Backend: Rust commands.
- Responsibilities:
  - media probe (duration, streams)
  - audio extraction to 16kHz mono WAV chunks
  - whisper.cpp/whisper-rs inference
  - emit progress events
  - write export files

### `apps/mobile` (Capacitor)
- Frontend: same React UI bundle/build config where possible.
- Native plugin: `TranscriptionPlugin`.
- Responsibilities:
  - pick/import media through Android-safe APIs
  - decode/extract audio (MediaCodec/MediaExtractor preferred; FFmpeg kit only if needed)
  - run whisper.cpp through JNI
  - foreground service for long-running jobs
  - save/share exports

## Transcription pipeline

1. **Input** - user selects video/audio.
2. **Probe** - read duration, audio streams, codec/container.
3. **Normalize** - convert audio to 16 kHz mono PCM16 WAV.
4. **Chunk** - split long audio into windows (e.g. 30-60s) with small overlap (e.g. 1-3s) for continuity.
5. **Infer** - run local Whisper model per chunk.
6. **Merge** - offset timestamps by chunk start; dedupe overlap; smooth segment boundaries.
7. **Post-process** - optional hallucination filtering, punctuation cleanup, language tag.
8. **Export** - TXT/SRT/VTT/JSON.

## Data model

```ts
type Segment = {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  confidence?: number;
  words?: { startMs: number; endMs: number; text: string }[];
};

type Transcript = {
  jobId: string;
  mediaName: string;
  language?: string;
  modelId: string;
  createdAt: string;
  durationMs?: number;
  segments: Segment[];
};
```

## Event model

```ts
type JobEvent =
  | { type: 'status'; jobId: string; status: 'queued'|'probing'|'extracting'|'transcribing'|'merging'|'exporting'|'done'|'error'|'cancelled'; detail?: string }
  | { type: 'progress'; jobId: string; phase: ProgressPhase; percent: number;
      detail?: string; chunkIndex?: number; chunkTotal?: number; etaMs?: number }
  | { type: 'partial'; jobId: string; segments: Segment[] }
  | { type: 'result'; jobId: string; transcript: Transcript }
  | { type: 'error'; jobId: string; message: string; code?: string };
```

## Storage

- **Desktop**: app data dir for models/logs/job cache; user-chosen export path.
- **Android**: app-specific storage for models/cache; SAF/MediaStore for user exports.
- **Models**: store metadata JSON (`id`, `size`, `sha256`, `source`, `installedAt`).

## Performance principles

- Small quantized models by default on mobile.
- Chunking + overlap instead of whole-file in-memory decode.
- Stream partial results to UI.
- Cancel should stop native work quickly and clean temp files.
- Avoid keeping large audio buffers in JS/WebView.

## Security/privacy

- No audio leaves device by default.
- No telemetry by default.
- Model downloads only from explicit trusted sources with checksums.
- Logs must redact paths/keys as needed and avoid dumping transcript content by default.
