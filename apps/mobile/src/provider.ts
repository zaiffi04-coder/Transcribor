import type {
  ExportFormat,
  JobEvent,
  ModelInfo,
  ProgressPhase,
  Segment,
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
import {
  Transcription,
  knownJob,
  type JobEvent as NativeJobEvent,
  type ModelInfo as NativeModelInfo,
  type TranscriptionEvent,
} from './transcription-plugin.ts';

const PROGRESS_PHASES = new Set<ProgressPhase>([
  'probing',
  'extracting',
  'transcribing',
  'merging',
  'exporting',
]);

function toPhase(value: string): ProgressPhase | null {
  return PROGRESS_PHASES.has(value as ProgressPhase) ? (value as ProgressPhase) : null;
}

function toModelInfo(model: NativeModelInfo): ModelInfo {
  const recommended = model.recommended;
  return {
    id: model.id,
    name: model.name,
    sizeBytes: model.sizeBytes,
    installed: model.installed,
    recommended: recommended === 'mobile' || recommended === 'desktop' || recommended === 'both'
      ? recommended
      : undefined,
    quantization: model.quantization,
    description: model.description,
  };
}

function toJobEvent(event: NativeJobEvent): JobEvent | null {
  switch (event.type) {
    case 'status':
      return { type: 'status', jobId: event.jobId, status: event.status, detail: event.detail };
    case 'progress': {
      const phase = toPhase(event.phase);
      if (!phase) return null;
      return {
        type: 'progress',
        jobId: event.jobId,
        phase,
        percent: event.percent,
        detail: event.detail,
        chunkIndex: event.chunkIndex,
        chunkTotal: event.chunkTotal,
        etaMs: event.etaMs,
      };
    }
    case 'partial':
      return { type: 'partial', jobId: event.jobId, segments: event.segments as Segment[] };
    case 'result':
      return { type: 'result', jobId: event.jobId, transcript: event.transcript as Transcript };
    case 'error':
      return { type: 'error', jobId: event.jobId, message: event.message, code: event.code };
    default:
      return null;
  }
}

/**
 * Capacitor implementation of the shared provider contract. The native side owns
 * file access (SAF) and inference; only paths and small JSON objects cross the bridge.
 */
export class CapacitorTranscriptionProvider implements TranscriptionProvider {
  readonly id = 'android-capacitor' as const;

  private listener?: Promise<{ remove: () => Promise<void> }>;
  private activeJobId: string | null = null;
  private buffered: TranscriptionEvent[] = [];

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
    const { models } = await Transcription.listModels();
    return models.map(toModelInfo);
  }

  async downloadModel(
    id: string,
    onProgress: (percent: number, detail?: string) => void,
  ): Promise<void> {
    const handle = await Transcription.addListener('jobEvent', (event) => {
      if (event.type !== 'model-progress' || event.id !== id) return;
      onProgress(event.percent, event.detail);
    });
    try {
      await Transcription.downloadModel({ id });
    } finally {
      await handle.remove();
    }
  }

  async deleteModel(id: string): Promise<void> {
    await Transcription.deleteModel({ id });
  }

  async pickMedia(): Promise<PickedMedia> {
    return Transcription.pickMedia();
  }

  async startJob(
    req: TranscriptionRequest,
    onEvent: (event: JobEvent) => void,
  ): Promise<{ jobId: string }> {
    await this.ensureListener(onEvent);
    this.buffered = [];
    this.activeJobId = null;
    const result = await Transcription.startJob(req);
    this.activeJobId = result.jobId;
    const queued = this.buffered;
    this.buffered = [];
    for (const event of queued) {
      if (event.type === 'model-progress') continue;
      const mapped = toJobEvent(event);
      if (mapped && mapped.jobId === this.activeJobId) onEvent(mapped);
    }
    return { jobId: result.jobId };
  }

  async cancelJob(jobId: string): Promise<void> {
    await Transcription.cancelJob({ jobId });
  }

  async getJob(jobId: string): Promise<JobSnapshot | null> {
    const snapshot = knownJob(await Transcription.getJob({ jobId }));
    if (!snapshot) return null;
    const phase = snapshot.phase ? toPhase(snapshot.phase) : undefined;
    return {
      status: snapshot.status,
      phase: phase ?? undefined,
      percent: snapshot.percent,
      detail: snapshot.detail,
    };
  }

  async exportTranscript(jobId: string, format: ExportFormat): Promise<ExportResult> {
    const result = await Transcription.exportTranscript({ jobId, format });
    return {
      format: result.format,
      content: result.content,
      suggestedName: result.suggestedName,
    };
  }

  async saveExport(
    jobId: string,
    format: ExportFormat,
    suggestedName: string,
  ): Promise<{ path: string }> {
    return Transcription.saveExport({ jobId, format, suggestedName });
  }

  async dispose(): Promise<void> {
    if (this.listener) {
      const handle = await this.listener;
      await handle.remove();
      this.listener = undefined;
    }
  }

  private async ensureListener(onEvent: (event: JobEvent) => void): Promise<void> {
    if (!this.listener) {
      this.listener = Transcription.addListener('jobEvent', (event) => {
        if (event.type === 'model-progress') return;
        const mapped = toJobEvent(event);
        if (!mapped) return;
        if (!this.activeJobId) {
          this.buffered.push(event);
          return;
        }
        if (mapped.jobId === this.activeJobId) onEvent(mapped);
      });
    }
    await this.listener;
  }
}
