import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import type {
  ExportFormat,
  JobEvent,
  JobStatus,
  ModelInfo,
  ProgressPhase,
  Transcript,
  TranscriptionRequest,
} from '@transcriptor/core';
import type {
  ExportResult,
  JobSnapshot,
  PickedMedia,
  ProviderCapabilities,
  TranscriptionProvider,
} from '@transcriptor/transcription-contract';

const JOB_EVENT = 'transcriptor://job-event';
const MODEL_EVENT = 'transcriptor://model-event';

type ModelEventPayload =
  | { type: 'progress'; modelId: string; percent: number; detail?: string }
  | { type: 'done'; modelId: string }
  | { type: 'error'; modelId: string; code: string; message: string };

interface RustExportPayload {
  format: ExportFormat;
  content: string;
  suggestedName: string;
  savedPath?: string;
}

interface RustJobSnapshot {
  status: JobStatus;
  phase?: ProgressPhase;
  percent?: number;
  detail?: string;
  chunkIndex?: number;
  chunkTotal?: number;
  etaMs?: number;
}

const MEDIA_FILTERS = [
  {
    name: 'Audio & video',
    extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'],
  },
];

export class ProviderError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
  }
}

function errorFromRecord(record: Record<string, unknown>): ProviderError {
  const code = typeof record.code === 'string' ? record.code : 'TAURI_ERROR';
  const message =
    typeof record.message === 'string' ? record.message : 'The native command failed.';
  return new ProviderError(code, message);
}

/** Tauri rejects with strings, plain objects, or Error instances depending on the bridge. */
function normalizeError(value: unknown): Error {
  if (value instanceof ProviderError) return value;
  if (value instanceof Error) return new ProviderError('TAURI_ERROR', value.message);
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object') {
        return errorFromRecord(parsed as Record<string, unknown>);
      }
    } catch {
      // Not JSON; fall through to the bracketed-code / plain-message forms.
    }
    const match = /^\[([A-Z0-9_]+)\]\s*(.*)$/.exec(value);
    if (match) return new ProviderError(match[1] ?? 'TAURI_ERROR', match[2] ?? value);
    return new ProviderError('TAURI_ERROR', value);
  }
  if (value && typeof value === 'object') {
    return errorFromRecord(value as Record<string, unknown>);
  }
  return new ProviderError('UNKNOWN', String(value));
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

function filterFor(format: ExportFormat) {
  const label = format.toUpperCase();
  return { name: `${label} transcript`, extensions: [format] };
}

/**
 * Tauri implementation of the shared provider contract. All media/model/export payloads
 * are file paths or small JSON strings; no audio bytes are passed through the WebView.
 */
export class TauriTranscriptionProvider implements TranscriptionProvider {
  readonly id = 'desktop-tauri' as const;

  private readonly jobHandlers = new Map<string, (event: JobEvent) => void>();
  private readonly modelHandlers = new Map<
    string,
    (percent: number, detail?: string) => void
  >();
  private jobListener?: Promise<UnlistenFn>;
  private modelListener?: Promise<UnlistenFn>;

  capabilities(): ProviderCapabilities {
    return {
      pickMedia: true,
      saveExport: true,
      modelManagement: true,
      getJob: true,
      cancel: true,
    };
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      return await invoke<ModelInfo[]>('list_models');
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async downloadModel(
    id: string,
    onProgress: (percent: number, detail?: string) => void,
  ): Promise<void> {
    await this.ensureModelListener();
    this.modelHandlers.set(id, onProgress);
    try {
      await invoke<void>('download_model', { id });
    } catch (error) {
      throw normalizeError(error);
    } finally {
      this.modelHandlers.delete(id);
    }
  }

  async deleteModel(id: string): Promise<void> {
    try {
      await invoke<void>('delete_model', { id });
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async pickMedia(): Promise<PickedMedia> {
    try {
      const selected: string | string[] | null = await open({
        multiple: false,
        directory: false,
        filters: MEDIA_FILTERS,
      });
      const path = Array.isArray(selected) ? selected[0] : selected;
      if (!path) {
        throw new ProviderError('PICK_CANCELLED', 'No media file was selected.');
      }
      return { path, name: baseName(path) };
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async startJob(
    req: TranscriptionRequest,
    onEvent: (event: JobEvent) => void,
  ): Promise<{ jobId: string }> {
    // Register the listener before invoking so no early native event is missed.
    await this.ensureJobListener();
    const localId = `job-${crypto.randomUUID()}`;
    this.jobHandlers.set(localId, onEvent);
    try {
      const result = await invoke<{ jobId: string }>('start_job', {
        req,
        jobId: localId,
      });
      if (result.jobId !== localId) {
        this.jobHandlers.delete(localId);
        this.jobHandlers.set(result.jobId, onEvent);
      }
      return { jobId: result.jobId };
    } catch (error) {
      this.jobHandlers.delete(localId);
      throw normalizeError(error);
    }
  }

  async cancelJob(jobId: string): Promise<void> {
    try {
      // Native side emits the terminal `status: cancelled` event.
      await invoke<void>('cancel_job', { jobId });
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async getJob(jobId: string): Promise<JobSnapshot | null> {
    try {
      return await invoke<RustJobSnapshot | null>('get_job', { jobId });
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async getTranscript(jobId: string): Promise<Transcript | null> {
    try {
      return await invoke<Transcript | null>('get_transcript', { jobId });
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async exportTranscript(jobId: string, format: ExportFormat): Promise<ExportResult> {
    try {
      const payload = await invoke<RustExportPayload>('export_transcript', {
        jobId,
        format,
      });
      return {
        format: payload.format,
        content: payload.content,
        suggestedName: payload.suggestedName,
      };
    } catch (error) {
      throw normalizeError(error);
    }
  }

  async saveExport(
    jobId: string,
    format: ExportFormat,
    suggestedName: string,
  ): Promise<{ path: string }> {
    try {
      const selected = await save({
        defaultPath: suggestedName,
        filters: [filterFor(format)],
      });
      if (!selected) {
        throw new ProviderError('SAVE_CANCELLED', 'No export location was selected.');
      }
      const payload = await invoke<RustExportPayload>('export_transcript', {
        jobId,
        format,
        targetPath: selected,
      });
      return { path: payload.savedPath ?? selected };
    } catch (error) {
      throw normalizeError(error);
    }
  }

  /** Release native listeners; optional for apps that tear down the provider. */
  async dispose(): Promise<void> {
    const pending: Promise<UnlistenFn>[] = [];
    if (this.jobListener) pending.push(this.jobListener);
    if (this.modelListener) pending.push(this.modelListener);
    const results = await Promise.allSettled(pending);
    for (const result of results) {
      if (result.status === 'fulfilled') result.value();
    }
    this.jobListener = undefined;
    this.modelListener = undefined;
    this.jobHandlers.clear();
    this.modelHandlers.clear();
  }

  private async ensureJobListener(): Promise<void> {
    if (!this.jobListener) {
      this.jobListener = listen<JobEvent>(JOB_EVENT, ({ payload }) => {
        const handler = this.jobHandlers.get(payload.jobId);
        if (!handler) return;
        try {
          handler(payload);
        } catch (error) {
          console.error('[desktop] job event handler failed', error);
        }
      }).catch((error: unknown) => {
        this.jobListener = undefined;
        throw normalizeError(error);
      });
    }
    await this.jobListener;
  }

  private async ensureModelListener(): Promise<void> {
    if (!this.modelListener) {
      this.modelListener = listen<ModelEventPayload>(MODEL_EVENT, ({ payload }) => {
        if (payload.type !== 'progress') return;
        const handler = this.modelHandlers.get(payload.modelId);
        if (!handler) return;
        try {
          handler(payload.percent, payload.detail);
        } catch (error) {
          console.error('[desktop] model progress handler failed', error);
        }
      }).catch((error: unknown) => {
        this.modelListener = undefined;
        throw normalizeError(error);
      });
    }
    await this.modelListener;
  }
}
