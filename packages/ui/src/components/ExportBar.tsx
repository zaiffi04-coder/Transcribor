import type { ExportFormat } from '@transcriptor/core';

const FORMATS: ExportFormat[] = ['txt', 'srt', 'vtt', 'json'];

interface ExportBarProps {
  canExport: boolean;
  exportingFormat: ExportFormat | null;
  exportPath?: string;
  onExport: (format: ExportFormat) => void;
}

export function ExportBar({ canExport, exportingFormat, exportPath, onExport }: ExportBarProps) {
  return (
    <section className="ts-export-bar" aria-labelledby="ts-export-heading">
      <h2 id="ts-export-heading" className="ts-label">Export</h2>
      <div className="ts-export-grid">
        {FORMATS.map((format) => {
          const busy = exportingFormat === format;
          return (
            <button
              key={format}
              type="button"
              className="ts-button"
              disabled={!canExport || exportingFormat !== null}
              aria-busy={busy}
              onClick={() => onExport(format)}
            >
              {busy ? 'Saving…' : format.toUpperCase()}
            </button>
          );
        })}
      </div>
      {exportPath ? <p className="ts-export-result">Saved: {exportPath}</p> : null}
      {!canExport ? <p className="ts-hint">Finish transcription to enable export.</p> : null}
    </section>
  );
}
