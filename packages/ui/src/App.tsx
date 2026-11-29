import { useEffect, useMemo, useRef, useState } from 'react';
import type { TranscriptionProvider } from '@transcriptor/transcription-contract';
import { MockTranscriptionProvider } from './mock-provider.ts';
import { useTranscription } from './use-transcription.ts';
import { AppShell } from './components/AppShell.tsx';
import { MediaPickerCard } from './components/MediaPickerCard.tsx';
import { ModelCard } from './components/ModelCard.tsx';
import { LanguageSelect } from './components/LanguageSelect.tsx';
import { RunControls } from './components/RunControls.tsx';
import { PhaseProgress } from './components/PhaseProgress.tsx';
import { PartialResults } from './components/PartialResults.tsx';
import { TranscriptEditor } from './components/TranscriptEditor.tsx';
import { ExportBar } from './components/ExportBar.tsx';
import { ErrorBanner } from './components/ErrorBanner.tsx';
import { ModelManagerDrawer } from './components/ModelManagerDrawer.tsx';
import './styles.css';

export type AppProps = { provider?: TranscriptionProvider };

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  const tag = element.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || element.isContentEditable;
}

export function App({ provider: injected }: AppProps) {
  const provider = useMemo(() => injected ?? new MockTranscriptionProvider(), [injected]);
  const { state, capabilities, isActive, canStart, canCancel, hasOutput, actions } = useTranscription(provider);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const transcriptRegionRef = useRef<HTMLElement>(null);
  const previousStatus = useRef(state.status);

  useEffect(() => {
    if (previousStatus.current !== 'done' && state.status === 'done') {
      transcriptRegionRef.current?.focus();
    }
    previousStatus.current = state.status;
  }, [state.status]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (isTypingTarget(event.target)) return;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && key === 'o') {
        event.preventDefault();
        void actions.pickMedia().then((handled) => {
          if (!handled) fileInputRef.current?.click();
        });
      } else if (mod && event.key === 'Enter') {
        event.preventDefault();
        if (canStart) void actions.start();
      } else if (mod && key === 's') {
        event.preventDefault();
        void actions.exportNow('txt');
      } else if (event.key === 'Escape' && !drawerOpen) {
        if (canCancel) {
          event.preventDefault();
          void actions.cancel();
        }
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actions, canStart, canCancel, drawerOpen]);

  const banner = state.error ? (
    <ErrorBanner
      kind="error"
      message={state.error.message}
      code={state.error.code}
      onRetry={actions.dismissError}
      onDismiss={actions.dismissError}
    />
  ) : state.notice ? (
    <ErrorBanner
      kind={state.notice.kind}
      message={state.notice.message}
      onDismiss={actions.dismissNotice}
    />
  ) : null;

  const statusText = state.detail
    ? `${state.status} · ${state.detail}`
    : state.status.replace(/^./, (char) => char.toUpperCase());

  return (
    <AppShell
      canManageModels={capabilities.modelManagement}
      onOpenModelManager={() => setDrawerOpen(true)}
      statusStrip={
        <>
          <span aria-live="polite">{statusText}{state.percent ? ` · ${state.percent}%` : ''}</span>
          {canCancel || state.status === 'cancelling' ? (
            <button
              type="button"
              className="ts-button ts-button--danger"
              onClick={() => void actions.cancel()}
              disabled={!canCancel}
            >
              {state.status === 'cancelling' ? 'Cancelling…' : 'Cancel'}
            </button>
          ) : null}
        </>
      }
    >
      <main className="ts-workspace" id="ts-main">
        <section className="ts-panel" aria-label="Source">
          <MediaPickerCard
            media={state.media}
            disabled={isActive || state.status === 'cancelling'}
            onFile={actions.setMediaFromFile}
            onNativePick={actions.pickMedia}
            onClear={() => actions.setMedia(null)}
            inputRef={fileInputRef}
          />
          <ModelCard
            models={state.models}
            selectedId={state.modelId}
            downloadProgress={state.downloadProgress}
            disabled={isActive}
            onSelect={actions.selectModel}
            onDownload={(id) => void actions.downloadModel(id)}
          />
          <LanguageSelect
            value={state.language}
            disabled={isActive}
            onChange={actions.setLanguage}
          />
          <RunControls
            canStart={canStart}
            canCancel={canCancel}
            cancelling={state.status === 'cancelling'}
            failed={state.status === 'error'}
            hasModel={state.models.some((model) => model.installed)}
            onStart={() => void actions.start()}
            onCancel={() => void actions.cancel()}
          />
        </section>

        <section className="ts-panel" aria-label="Output">
          {banner}
          <PhaseProgress
            status={state.status}
            phase={state.phase}
            percent={state.percent}
            detail={state.detail}
            chunkIndex={state.chunkIndex}
            chunkTotal={state.chunkTotal}
            etaMs={state.etaMs}
          />
          {state.partial.length > 0 && !state.transcript ? (
            <PartialResults
              segments={state.partial}
              retained={state.status === 'cancelled' || state.status === 'error'}
            />
          ) : null}
          <TranscriptEditor
            transcript={state.transcript}
            fallbackSegments={[]}
            locked={isActive}
            regionRef={transcriptRegionRef}
            onChange={actions.updateTranscript}
          />
          <ExportBar
            canExport={Boolean(state.transcript) && !isActive}
            exportingFormat={state.exportingFormat}
            exportPath={state.exportPath}
            onExport={(format) => void actions.exportNow(format)}
          />
          {!hasOutput ? (
            <p className="ts-hint">
              Ctrl/Cmd+O choose media · Ctrl/Cmd+Enter transcribe · Ctrl/Cmd+S export TXT · Esc cancel.
            </p>
          ) : null}
        </section>
      </main>

      <ModelManagerDrawer
        open={drawerOpen}
        models={state.models}
        downloadProgress={state.downloadProgress}
        onClose={() => setDrawerOpen(false)}
        onInstall={(id) => void actions.downloadModel(id)}
        onDelete={(id) => void actions.deleteModel(id)}
      />
    </AppShell>
  );
}
