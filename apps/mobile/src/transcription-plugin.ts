import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

/**
 * Typed wrapper for the Android `Transcription` Capacitor plugin.
 *
 * Deliberately self-contained: the shared transcription contract is being
 * extended in parallel (capabilities/pickMedia/saveExport/getJob and richer
 * progress). These shapes mirror that planned shape so the provider can be
 * wired without casting through `any`.
 *
 * Native bridge rules:
 *  - media and exports are passed as file paths / SAF URIs, never as blobs;
 *  - all events arrive on the `jobEvent` channel;
 *  - native resolves `listModels()` as `{ models }` and an unknown `getJob()`
 *    as `{ found: false }`, which this wrapper normalizes.
 */

export type ExportFormat = 'txt' | 'srt' | 'vtt' | 'json';

export type JobStatus =
  | 'queued'
  | 'probing'
  | 'extracting'
  | 'transcribing'
  | 'merging'
  | 'done'
  | 'error'
  | 'cancelled';

export interface Word {
  startMs: number;
  endMs: number;
  text: string;
  confidence?: number;
}

export interface Segment {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  confidence?: number;
  words?: Word[];
}

export interface Transcript {
  jobId: string;
  mediaName: string;
  language?: string;
  modelId: string;
  createdAt: string;
  durationMs?: number;
  segments: Segment[];
}

export interface ModelInfo {
  id: string;
  name: string;
  sizeBytes?: number;
  installed: boolean;
  recommended?: 'mobile' | 'desktop' | 'both' | string;
  quantization?: string;
  description?: string;
  /** PENDING_PIN until a trusted source and digest are configured. */
  sha256?: string;
  source?: string;
  installedAt?: string;
}

export interface TranscriptionRequest {
  mediaPath: string;
  mediaName: string;
  modelId: string;
  language?: string;
  outputFormats: ExportFormat[];
}

export interface ProgressDetail {
  detail?: string;
  chunkIndex?: number;
  chunkTotal?: number;
  etaMs?: number;
}

export type JobEvent =
  | { type: 'status'; jobId: string; status: JobStatus; detail?: string }
  | {
      type: 'progress';
      jobId: string;
      phase: string;
      percent: number;
      detail?: string;
      chunkIndex?: number;
      chunkTotal?: number;
      etaMs?: number;
    }
  | { type: 'partial'; jobId: string; segments: Segment[] }
  | { type: 'result'; jobId: string; transcript: Transcript }
  | { type: 'error'; jobId: string; message: string; code?: string };

export interface ModelProgressEvent {
  type: 'model-progress';
  id: string;
  percent: number;
  detail?: string;
}

export type TranscriptionEvent = JobEvent | ModelProgressEvent;

export interface Capabilities {
  id: 'android-capacitor';
  platform: 'android';
  localTranscription: boolean;
  cloudTranscription: false;
  engine: string;
  engineAvailable: boolean;
  audioContract: string;
  audio: { container: 'wav'; encoding: 'PCM16'; sampleRateHz: 16000; channels: 1 };
  chunkMs: number;
  overlapMs: number;
  pickMedia: true;
  modelManagement: true;
  modelDownloads: true;
  saveExport: true;
  getJob: true;
  foregroundService: true;
}

export interface PickedMedia {
  /** Absolute path to a copy inside the app cache. No `File.path` assumption. */
  path: string;
  name: string;
}

export interface JobSnapshot extends ProgressDetail {
  jobId: string;
  status: JobStatus;
  phase?: string;
  percent?: number;
  hasTranscript: boolean;
  code?: string;
  message?: string;
}

export interface ExportResult {
  jobId: string;
  format: ExportFormat;
  content: string;
  suggestedName: string;
}

export interface TranscriptionPlugin {
  capabilities(): Promise<Capabilities>;
  listModels(): Promise<{ models: ModelInfo[] }>;
  downloadModel(options: {
    id: string;
    /** Explicit trusted HTTPS source; omit to stage metadata only. */
    url?: string;
    /** 64-char hex digest; required together with `url`. */
    sha256?: string;
  }): Promise<{ id: string; installed: boolean; sizeBytes?: number; sha256?: string }>;
  deleteModel(options: { id: string }): Promise<{ id: string; deleted: boolean }>;
  pickMedia(): Promise<PickedMedia>;
  startJob(options: TranscriptionRequest): Promise<{ jobId: string }>;
  cancelJob(options: { jobId: string }): Promise<{ jobId: string; cancelled: boolean }>;
  exportTranscript(options: {
    jobId: string;
    format: ExportFormat;
  }): Promise<ExportResult>;
  saveExport(options: {
    jobId: string;
    format: ExportFormat;
    suggestedName: string;
  }): Promise<{ path: string; name?: string }>;
  /** Resolves with `{ found: false }` when the job id is unknown. */
  getJob(options: { jobId: string }): Promise<JobSnapshot | { found: false }>;
  addListener(
    eventName: 'jobEvent',
    listener: (event: TranscriptionEvent) => void,
  ): Promise<PluginListenerHandle>;
}

export const Transcription = registerPlugin<TranscriptionPlugin>('Transcription');

export default Transcription;

/** Narrow an unknown job snapshot to the contract shape used by the UI. */
export function knownJob(snapshot: Awaited<ReturnType<TranscriptionPlugin['getJob']>>): JobSnapshot | null {
  if ('found' in snapshot) return null;
  const job: JobSnapshot = snapshot;
  return {
    ...job,
    // Native uses -1 for "unknown"; keep the UI contract optional-only.
    chunkIndex: job.chunkIndex !== undefined && job.chunkIndex >= 0 ? job.chunkIndex : undefined,
    chunkTotal: job.chunkTotal !== undefined && job.chunkTotal >= 0 ? job.chunkTotal : undefined,
    etaMs: job.etaMs !== undefined && job.etaMs >= 0 ? job.etaMs : undefined,
  };
}
