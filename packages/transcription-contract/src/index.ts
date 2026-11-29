import type {
  ExportFormat,
  JobEvent,
  JobStatus,
  ModelInfo,
  ProgressPhase,
  Transcript,
  TranscriptionRequest,
} from '@transcriptor/core';

export interface ExportResult {
  format: ExportFormat;
  content: string;
  suggestedName: string;
}

export interface PickedMedia {
  path: string;
  name: string;
  durationMs?: number;
}

export interface ProviderCapabilities {
  pickMedia: boolean;
  saveExport: boolean;
  modelManagement: boolean;
  getJob: boolean;
  cancel: boolean;
}

export interface JobSnapshot {
  status: JobStatus;
  phase?: ProgressPhase;
  percent?: number;
  detail?: string;
}

export interface TranscriptionProvider {
  readonly id: 'desktop-tauri' | 'android-capacitor' | 'mock';

  capabilities(): ProviderCapabilities;

  listModels(): Promise<ModelInfo[]>;
  downloadModel?(id: string, onProgress: (percent: number, detail?: string) => void): Promise<void>;
  deleteModel?(id: string): Promise<void>;

  pickMedia?(): Promise<PickedMedia>;

  startJob(req: TranscriptionRequest, onEvent: (e: JobEvent) => void): Promise<{ jobId: string }>;
  cancelJob(jobId: string): Promise<void>;
  getJob?(jobId: string): Promise<JobSnapshot | null>;
  getTranscript?(jobId: string): Promise<Transcript | null>;

  exportTranscript(jobId: string, format: ExportFormat): Promise<ExportResult>;
  saveExport?(jobId: string, format: ExportFormat, suggestedName: string): Promise<{ path: string }>;
}

export type {
  ExportFormat,
  JobEvent,
  JobStatus,
  ModelInfo,
  ProgressPhase,
  Transcript,
  TranscriptionRequest,
};
