import {
  formatTranscript,
  type ExportFormat,
  type JobEvent,
  type JobStatus,
  type ModelInfo,
  type ProgressPhase,
  type Segment,
  type Transcript,
  type TranscriptionRequest,
} from '@transcriptor/core';
import type {
  ExportResult,
  JobSnapshot,
  PickedMedia,
  ProviderCapabilities,
  TranscriptionProvider,
} from '@transcriptor/transcription-contract';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface MockJob {
  transcript?: Transcript;
  cancelled: boolean;
  status: JobStatus;
  phase?: ProgressPhase;
  percent: number;
  detail?: string;
}

/**
 * Demo-only provider. It emits the same event contract as native adapters but never
 * performs real inference. Native adapters must replace it in the app entry points.
 */
export class MockTranscriptionProvider implements TranscriptionProvider {
  readonly id = 'mock' as const;
  private jobs = new Map<string, MockJob>();
  private models: ModelInfo[] = [
    { id: 'tiny.en-q5_1', name: 'Whisper Tiny (EN)', sizeBytes: 32_000_000, installed: true, recommended: 'mobile', quantization: 'q5_1' },
    { id: 'base-q5_1', name: 'Whisper Base', sizeBytes: 57_000_000, installed: true, recommended: 'both', quantization: 'q5_1' },
    { id: 'small-q5_1', name: 'Whisper Small', sizeBytes: 181_000_000, installed: false, recommended: 'desktop', quantization: 'q5_1' },
  ];

  capabilities(): ProviderCapabilities {
    return {
      pickMedia: true,
      saveExport: false,
      modelManagement: true,
      getJob: true,
      cancel: true,
    };
  }

  async listModels(): Promise<ModelInfo[]> {
    return this.models.map((model) => ({ ...model }));
  }

  async downloadModel(id: string, onProgress: (percent: number, detail?: string) => void): Promise<void> {
    const model = this.models.find((item) => item.id === id);
    if (!model) throw new Error('MODEL_NOT_FOUND: unknown model id');
    for (let percent = 0; percent <= 100; percent += 25) {
      if (percent === 100) break;
      onProgress(percent, 'Demo download');
      await sleep(120);
    }
    model.installed = true;
    onProgress(100, 'Installed');
  }

  async deleteModel(id: string): Promise<void> {
    const model = this.models.find((item) => item.id === id);
    if (!model) throw new Error('MODEL_NOT_FOUND: unknown model id');
    model.installed = false;
  }

  /** The mock has no native file picker; the UI falls back to the WebView file input. */
  async pickMedia(): Promise<PickedMedia> {
    throw new Error('PICKER_UNAVAILABLE: use the file input in demo mode');
  }

  async startJob(req: TranscriptionRequest, onEvent: (event: JobEvent) => void): Promise<{ jobId: string }> {
    const jobId = `job-${Date.now().toString(36)}`;
    this.jobs.set(jobId, { cancelled: false, status: 'queued', percent: 0 });
    void this.run(jobId, req, onEvent);
    return { jobId };
  }

  private async run(jobId: string, req: TranscriptionRequest, onEvent: (event: JobEvent) => void): Promise<void> {
    const job = this.jobs.get(jobId);
    if (!job) return;

    const phases: Array<{ phase: ProgressPhase; percent: number; detail: string }> = [
      { phase: 'probing', percent: 10, detail: 'Reading media metadata' },
      { phase: 'extracting', percent: 28, detail: 'Normalizing to 16 kHz mono PCM16' },
      { phase: 'transcribing', percent: 65, detail: 'Chunk 1 of 2' },
      { phase: 'transcribing', percent: 78, detail: 'Chunk 2 of 2' },
      { phase: 'merging', percent: 92, detail: 'Finalizing segments' },
    ];

    const isCancelled = () => this.jobs.get(jobId)?.cancelled === true;
    const emit = (event: JobEvent) => {
      if (!isCancelled() || event.type === 'status' || event.type === 'error') onEvent(event);
    };

    try {
      for (const step of phases) {
        if (isCancelled()) throw new Error('CANCELLED');
        job.status = step.phase;
        job.phase = step.phase;
        job.percent = step.percent;
        job.detail = step.detail;
        emit({ type: 'status', jobId, status: step.phase, detail: step.detail });
        emit({
          type: 'progress',
          jobId,
          phase: step.phase,
          percent: step.percent,
          detail: step.detail,
          chunkIndex: step.phase === 'transcribing' ? step.percent === 65 ? 1 : 2 : undefined,
          chunkTotal: step.phase === 'transcribing' ? 2 : undefined,
          etaMs: step.phase === 'transcribing' ? 1400 : undefined,
        });

        if (step.phase === 'transcribing') {
          const segments: Segment[] = [
            { id: 'seg-1', startMs: 0, endMs: 2200, text: 'This is a mock transcription.' },
            { id: 'seg-2', startMs: 2200, endMs: 5200, text: 'Replace MockTranscriptionProvider with a native adapter.' },
          ];
          emit({ type: 'partial', jobId, segments: segments.slice(0, step.percent === 65 ? 1 : 2) });
        }
        await sleep(260);
      }

      if (isCancelled()) throw new Error('CANCELLED');

      const transcript: Transcript = {
        jobId,
        mediaName: req.mediaName,
        mediaPath: req.mediaPath,
        modelId: req.modelId,
        language: req.language || 'auto',
        createdAt: new Date().toISOString(),
        segments: [
          { id: 'seg-1', startMs: 0, endMs: 2200, text: 'This is a mock transcription.' },
          { id: 'seg-2', startMs: 2200, endMs: 5200, text: 'Replace MockTranscriptionProvider with a native adapter.' },
        ],
      };
      job.transcript = transcript;
      job.status = 'done';
      job.percent = 100;
      emit({ type: 'result', jobId, transcript });
      emit({ type: 'status', jobId, status: 'done', detail: 'Transcript ready' });
    } catch (error: unknown) {
      if (isCancelled()) {
        job.status = 'cancelled';
        onEvent({ type: 'status', jobId, status: 'cancelled', detail: 'Cancelled' });
      } else {
        job.status = 'error';
        onEvent({
          type: 'error',
          jobId,
          message: error instanceof Error ? error.message : 'Job failed',
          code: 'MOCK_JOB_FAILED',
        });
      }
    }
  }

  async cancelJob(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId);
    if (job) job.cancelled = true;
  }

  async getJob(jobId: string): Promise<JobSnapshot | null> {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    return { status: job.status, phase: job.phase, percent: job.percent, detail: job.detail };
  }

  async getTranscript(jobId: string): Promise<Transcript | null> {
    return this.jobs.get(jobId)?.transcript ?? null;
  }

  async exportTranscript(jobId: string, format: ExportFormat): Promise<ExportResult> {
    const transcript = this.jobs.get(jobId)?.transcript;
    if (!transcript) throw new Error('TRANSCRIPT_NOT_READY: finish transcription before exporting');
    return {
      format,
      content: formatTranscript(transcript, format),
      suggestedName: `${transcript.mediaName.replace(/\.[^.]+$/, '')}.${format}`,
    };
  }
}
