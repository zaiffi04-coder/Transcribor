import type { ModelInfo } from '@transcriptor/core';
import { DownloadIcon } from './Icons.tsx';

interface ModelCardProps {
  models: ModelInfo[];
  selectedId: string;
  downloadProgress: Record<string, number>;
  disabled: boolean;
  onSelect: (id: string) => void;
  onDownload: (id: string) => void;
}

function sizeLabel(bytes?: number): string {
  if (!bytes) return 'size unknown';
  return `~${Math.round(bytes / 1_000_000)} MB`;
}

export function ModelCard({
  models,
  selectedId,
  downloadProgress,
  disabled,
  onSelect,
  onDownload,
}: ModelCardProps) {
  return (
    <section className="ts-card" aria-labelledby="ts-model-heading">
      <h2 id="ts-model-heading">2. Model</h2>
      {models.length === 0 ? (
        <p className="ts-hint">Loading models…</p>
      ) : (
        <div className="ts-model-list" role="radiogroup" aria-labelledby="ts-model-heading">
          {models.map((model) => {
            const progress = downloadProgress[model.id];
            const downloading = progress !== undefined;
            return (
              <label
                key={model.id}
                className="ts-model-row"
                data-selected={model.id === selectedId}
              >
                <input
                  type="radio"
                  name="model"
                  value={model.id}
                  checked={model.id === selectedId}
                  disabled={disabled || !model.installed || downloading}
                  onChange={() => onSelect(model.id)}
                />
                <span>
                  <span className="ts-model-name">{model.name}</span>
                  <span className="ts-model-detail">
                    {model.quantization ? `${model.quantization} · ` : ''}{sizeLabel(model.sizeBytes)}
                    {model.installed ? ' · installed' : ' · not installed'}
                  </span>
                  {downloading ? (
                    <span className="ts-progress-track" aria-hidden="true">
                      <span className="ts-progress-fill" style={{ width: `${progress}%` }} />
                    </span>
                  ) : null}
                </span>
                {!model.installed && !downloading ? (
                  <button
                    type="button"
                    className="ts-button ts-icon-button"
                    aria-label={`Install ${model.name}`}
                    disabled={disabled}
                    onClick={() => onDownload(model.id)}
                  >
                    <DownloadIcon />
                  </button>
                ) : null}
                {downloading ? <span className="ts-meta">{progress}%</span> : null}
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}
