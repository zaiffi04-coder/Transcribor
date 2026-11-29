export type ExportFormat = 'txt' | 'srt' | 'vtt' | 'json';

export type JobStatus =
  | 'queued'
  | 'probing'
  | 'extracting'
  | 'transcribing'
  | 'merging'
  | 'exporting'
  | 'done'
  | 'error'
  | 'cancelled';

export type ProgressPhase = Extract<
  JobStatus,
  'queued' | 'probing' | 'extracting' | 'transcribing' | 'merging' | 'exporting'
>;

export interface ProgressDetail {
  phase: ProgressPhase;
  percent: number;
  detail?: string;
  chunkIndex?: number;
  chunkTotal?: number;
  etaMs?: number;
}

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
  mediaPath?: string;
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
  recommended?: 'mobile' | 'desktop' | 'both';
  quantization?: string;
  description?: string;
}

export interface TranscriptionRequest {
  mediaPath: string;
  mediaName: string;
  modelId: string;
  language?: string; // 'auto' or BCP-47/ISO code
  outputFormats: ExportFormat[];
}

export type JobEvent =
  | { type: 'status'; jobId: string; status: JobStatus; detail?: string }
  | { type: 'progress'; jobId: string; phase: ProgressPhase; percent: number; detail?: string; chunkIndex?: number; chunkTotal?: number; etaMs?: number }
  | { type: 'partial'; jobId: string; segments: Segment[] }
  | { type: 'result'; jobId: string; transcript: Transcript }
  | { type: 'error'; jobId: string; message: string; code?: string };
