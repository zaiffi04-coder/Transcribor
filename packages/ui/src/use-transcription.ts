import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ExportFormat,
  JobEvent,
  JobStatus,
  ModelInfo,
  ProgressPhase,
  Segment,
  Transcript,
} from '@transcriptor/core';
import type { PickedMedia, ProviderCapabilities, TranscriptionProvider } from '@transcriptor/transcription-contract';
import { describeError } from './transcript-edit.ts';

export type UiStatus = JobStatus | 'idle' | 'cancelling';

export interface UiError {
  message: string;
  code?: string;
}

export interface UiNotice {
  kind: 'warning' | 'success';
  message: string;
}

export interface TranscriptionState {
  status: UiStatus;
  phase: ProgressPhase | null;
  percent: number;
  detail: string;
  chunkIndex?: number;
  chunkTotal?: number;
  etaMs?: number;
  jobId: string | null;
  models: ModelInfo[];
  modelId: string;
  language: string;
  media: PickedMedia | null;
  transcript: Transcript | null;
  partial: Segment[];
  error: UiError | null;
  notice: UiNotice | null;
  exportingFormat: ExportFormat | null;
  exportPath?: string;
  downloadProgress: Record<string, number>;
}

const INITIAL_STATE: TranscriptionState = {
  status: 'idle',
  phase: null,
  percent: 0,
  detail: '',
  jobId: null,
  models: [],
  modelId: '',
  language: 'auto',
  media: null,
  transcript: null,
  partial: [],
  error: null,
  notice: null,
  exportingFormat: null,
  downloadProgress: {},
};

const ACTIVE_STATUSES: ReadonlySet<UiStatus> = new Set<UiStatus>([
  'queued',
  'probing',
  'extracting',
  'transcribing',
  'merging',
]);

const MIME_TYPES: Record<ExportFormat, string> = {
  txt: 'text/plain;charset=utf-8',
  srt: 'application/x-subrip;charset=utf-8',
  vtt: 'text/vtt;charset=utf-8',
  json: 'application/json;charset=utf-8',
};

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

function downloadText(content: string, filename: string, format: ExportFormat): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: MIME_TYPES[format] });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function useTranscription(provider: TranscriptionProvider) {
  const [state, setState] = useState<TranscriptionState>(INITIAL_STATE);

  const capabilities: ProviderCapabilities = useMemo(() => provider.capabilities(), [provider]);

  const patch = useCallback((partial: Partial<TranscriptionState>) => {
    setState((previous) => ({ ...previous, ...partial }));
  }, []);

  const handleEvent = useCallback((event: JobEvent) => {
    setState((previous) => {
      switch (event.type) {
        case 'status':
          return {
            ...previous,
            status: event.status,
            detail: event.detail ?? previous.detail,
            percent: event.status === 'done' ? 100 : previous.percent,
            notice: event.status === 'cancelled'
              ? { kind: 'warning', message: 'Cancelled. Temporary files were cleaned up.' }
              : event.status === 'error' ? null : previous.notice,
          };
        case 'progress':
          return {
            ...previous,
            status: event.phase,
            phase: event.phase,
            percent: clampPercent(event.percent),
            detail: event.detail ?? previous.detail,
            chunkIndex: event.chunkIndex,
            chunkTotal: event.chunkTotal,
            etaMs: event.etaMs,
          };
        case 'partial':
          return { ...previous, partial: event.segments };
        case 'result':
          return {
            ...previous,
            transcript: event.transcript,
            status: 'done',
            phase: 'merging',
            percent: 100,
          };
        case 'error':
          return {
            ...previous,
            status: 'error',
            error: { message: event.message, code: event.code },
            notice: null,
          };
        default:
          return previous;
      }
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    provider.listModels()
      .then((models) => {
        if (cancelled) return;
        setState((previous) => {
          const selected = models.some((model) => model.id === previous.modelId) ? previous.modelId : '';
          const fallback = models.find((model) => model.installed)?.id ?? models[0]?.id ?? '';
          return { ...previous, models, modelId: selected || fallback };
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) patch({ error: describeError(error) });
      });
    return () => { cancelled = true; };
  }, [provider, patch]);

  const setMedia = useCallback((media: PickedMedia | null) => {
    patch({
      media,
      transcript: null,
      partial: [],
      error: null,
      notice: null,
      jobId: null,
      status: 'idle',
      percent: 0,
      phase: null,
      exportPath: undefined,
    });
  }, [patch]);

  const setMediaFromFile = useCallback((file: File) => {
    const nativePath = (file as File & { path?: unknown }).path;
    setMedia({
      path: typeof nativePath === 'string' && nativePath ? nativePath : file.name,
      name: file.name,
    });
  }, [setMedia]);

  const pickMedia = useCallback(async (): Promise<boolean> => {
    if (!capabilities.pickMedia || !provider.pickMedia) return false;
    try {
      const picked = await provider.pickMedia();
      setMedia(picked);
    } catch (error: unknown) {
      patch({ error: describeError(error) });
    }
    return true;
  }, [capabilities.pickMedia, provider, setMedia, patch]);

  const selectModel = useCallback((modelId: string) => patch({ modelId, error: null }), [patch]);
  const setLanguage = useCallback((language: string) => patch({ language }), [patch]);
  const dismissError = useCallback(() => patch({ error: null }), [patch]);
  const dismissNotice = useCallback(() => patch({ notice: null }), [patch]);

  const start = useCallback(async () => {
    if (!state.media) {
      patch({ error: { message: 'Select a video or audio file first.' } });
      return;
    }
    const selected = state.models.find((model) => model.id === state.modelId);
    if (!selected?.installed) {
      patch({ error: { message: 'Install a model before transcribing.' } });
      return;
    }

    patch({
      status: 'queued',
      phase: null,
      percent: 0,
      detail: 'Queued',
      chunkIndex: undefined,
      chunkTotal: undefined,
      etaMs: undefined,
      jobId: null,
      transcript: null,
      partial: [],
      error: null,
      notice: null,
      exportPath: undefined,
    });

    try {
      const { jobId } = await provider.startJob({
        mediaPath: state.media.path,
        mediaName: state.media.name,
        modelId: state.modelId,
        language: state.language || 'auto',
        outputFormats: ['txt', 'srt', 'vtt', 'json'],
      }, handleEvent);
      patch({ jobId });
    } catch (error: unknown) {
      patch({
        status: 'error',
        error: describeError(error),
        notice: { kind: 'warning', message: 'Temporary files were cleaned up.' },
      });
    }
  }, [state.media, state.models, state.modelId, state.language, patch, provider, handleEvent]);

  const cancel = useCallback(async () => {
    if (!state.jobId || !ACTIVE_STATUSES.has(state.status)) return;
    patch({ status: 'cancelling' });
    try {
      await provider.cancelJob(state.jobId);
      patch({
        status: 'cancelled',
        notice: { kind: 'warning', message: 'Cancelled. Temporary files were cleaned up.' },
      });
    } catch (error: unknown) {
      patch({ status: state.status, error: describeError(error) });
    }
  }, [state.jobId, state.status, patch, provider]);

  const downloadModel = useCallback(async (id: string) => {
    if (!provider.downloadModel) {
      patch({ error: { message: 'Model installation is not supported by this adapter.' } });
      return;
    }
    patch({ downloadProgress: { ...state.downloadProgress, [id]: 0 }, error: null });
    try {
      await provider.downloadModel(id, (percent) => {
        setState((previous) => ({
          ...previous,
          downloadProgress: { ...previous.downloadProgress, [id]: clampPercent(percent) },
        }));
      });
      setState((previous) => {
        const models = previous.models.map((model) =>
          model.id === id ? { ...model, installed: true } : model,
        );
        const downloadProgress = { ...previous.downloadProgress };
        delete downloadProgress[id];
        return {
          ...previous,
          models,
          downloadProgress,
          modelId: previous.modelId || id,
          notice: { kind: 'success', message: 'Model installed.' },
        };
      });
    } catch (error: unknown) {
      patch({
        error: describeError(error),
        downloadProgress: Object.fromEntries(
          Object.entries(state.downloadProgress).filter(([key]) => key !== id),
        ),
      });
    }
  }, [provider, patch, state.downloadProgress]);

  const deleteModel = useCallback(async (id: string) => {
    if (!provider.deleteModel) {
      patch({ error: { message: 'Model removal is not supported by this adapter.' } });
      return;
    }
    try {
      await provider.deleteModel(id);
      setState((previous) => {
        const models = previous.models.map((model) =>
          model.id === id ? { ...model, installed: false } : model,
        );
        const modelId = previous.modelId === id
          ? models.find((model) => model.installed)?.id ?? ''
          : previous.modelId;
        return { ...previous, models, modelId, notice: { kind: 'success', message: 'Model removed.' } };
      });
    } catch (error: unknown) {
      patch({ error: describeError(error) });
    }
  }, [provider, patch]);

  const updateTranscript = useCallback((transcript: Transcript | null) => {
    patch({ transcript });
  }, [patch]);

  const exportNow = useCallback(async (format: ExportFormat) => {
    if (!state.jobId || !state.transcript || state.exportingFormat) return;
    patch({ exportingFormat: format, error: null });
    try {
      const result = await provider.exportTranscript(state.jobId, format);
      if (capabilities.saveExport && provider.saveExport) {
        const saved = await provider.saveExport(state.jobId, format, result.suggestedName);
        patch({
          exportPath: saved.path,
          notice: { kind: 'success', message: `${format.toUpperCase()} saved to a chosen location.` },
        });
      } else {
        downloadText(result.content, result.suggestedName, format);
        patch({ notice: { kind: 'success', message: `${format.toUpperCase()} downloaded.` } });
      }
    } catch (error: unknown) {
      patch({ error: describeError(error) });
    } finally {
      patch({ exportingFormat: null });
    }
  }, [state.jobId, state.transcript, state.exportingFormat, patch, provider, capabilities.saveExport]);

  const isActive = ACTIVE_STATUSES.has(state.status);
  const canStart = Boolean(state.media && state.models.find((model) => model.id === state.modelId)?.installed) && !isActive && state.status !== 'cancelling';
  const canCancel = isActive && capabilities.cancel && state.status !== 'cancelling';
  const hasOutput = Boolean(state.transcript || state.partial.length > 0);

  return {
    state,
    capabilities,
    isActive,
    canStart,
    canCancel,
    hasOutput,
    actions: {
      setMedia,
      setMediaFromFile,
      pickMedia,
      selectModel,
      setLanguage,
      start,
      cancel,
      downloadModel,
      deleteModel,
      updateTranscript,
      exportNow,
      dismissError,
      dismissNotice,
    },
  };
}
