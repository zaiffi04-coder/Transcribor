import { useEffect, useRef } from 'react';
import type { ModelInfo } from '@transcriptor/core';
import { CloseIcon, DownloadIcon, TrashIcon } from './Icons.tsx';

interface ModelManagerDrawerProps {
  open: boolean;
  models: ModelInfo[];
  downloadProgress: Record<string, number>;
  onClose: () => void;
  onInstall: (id: string) => void;
  onDelete: (id: string) => void;
}

function sizeLabel(bytes?: number): string {
  if (!bytes) return 'size unknown';
  return `~${Math.round(bytes / 1_000_000)} MB`;
}

export function ModelManagerDrawer({
  open,
  models,
  downloadProgress,
  onClose,
  onInstall,
  onDelete,
}: ModelManagerDrawerProps) {
  const panelRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const totalBytes = models.reduce((sum, model) => sum + (model.installed ? model.sizeBytes ?? 0 : 0), 0);

  useEffect(() => {
    if (!open) return;
    triggerRef.current = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])'),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      triggerRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <>
      <button
        type="button"
        className="ts-drawer-scrim"
        aria-label="Close model manager"
        onClick={onClose}
      />
      <aside
        ref={panelRef}
        className="ts-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ts-drawer-heading"
      >
        <h2 id="ts-drawer-heading">Model manager</h2>
        <button
          ref={closeRef}
          type="button"
          className="ts-button ts-icon-button"
          aria-label="Close model manager"
          onClick={onClose}
        >
          <CloseIcon aria-hidden="true" />
        </button>
        <p className="ts-hint">
          Models are stored on this device. Installed models: {models.filter((model) => model.installed).length}.
          {' '}Storage used: {sizeLabel(totalBytes)}.
        </p>
        <div className="ts-model-list">
          {models.map((model) => {
            const progress = downloadProgress[model.id];
            return (
              <div className="ts-model-row" key={model.id}>
                <span>
                  <span className="ts-model-name">{model.name}</span>
                  <span className="ts-model-detail">
                    {sizeLabel(model.sizeBytes)}
                    {model.quantization ? ` · ${model.quantization}` : ''}
                    {' · '}{model.installed ? 'installed' : 'not installed'}
                  </span>
                  {progress !== undefined ? (
                    <span className="ts-progress-track" aria-hidden="true">
                      <span className="ts-progress-fill" style={{ width: `${progress}%` }} />
                    </span>
                  ) : null}
                </span>
                {model.installed ? (
                  <button
                    type="button"
                    className="ts-button ts-button--danger ts-icon-button"
                    aria-label={`Remove ${model.name}`}
                    onClick={() => onDelete(model.id)}
                  >
                    <TrashIcon aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="ts-button ts-icon-button"
                    aria-label={`Install ${model.name}`}
                    disabled={progress !== undefined}
                    onClick={() => onInstall(model.id)}
                  >
                    <DownloadIcon aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <p className="ts-hint">
          Checksums are verified before a model is marked installed. Model weights are never committed
          to this repository.
        </p>
      </aside>
    </>
  );
}
