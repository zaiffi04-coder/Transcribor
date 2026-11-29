import { useRef, useState, type RefObject } from 'react';
import type { PickedMedia } from '@transcriptor/transcription-contract';
import { FileIcon } from './Icons.tsx';

interface MediaPickerCardProps {
  media: PickedMedia | null;
  disabled: boolean;
  onFile: (file: File) => void;
  onNativePick: () => Promise<boolean>;
  onClear: () => void;
  inputRef?: RefObject<HTMLInputElement>;
}

export function MediaPickerCard({ media, disabled, onFile, onNativePick, onClear, inputRef }: MediaPickerCardProps) {
  const localRef = useRef<HTMLInputElement>(null);
  const fileRef = inputRef ?? localRef;
  const [dragging, setDragging] = useState(false);

  async function choose() {
    if (disabled) return;
    const handled = await onNativePick();
    if (!handled) fileRef.current?.click();
  }

  return (
    <section className="ts-card" aria-labelledby="ts-media-heading">
      <h2 id="ts-media-heading">1. Source media</h2>
      <div
        className="ts-dropzone"
        data-dragging={dragging}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files?.[0];
          if (file && !disabled) onFile(file);
        }}
      >
        <FileIcon size={24} />
        {media ? (
          <>
            <span className="ts-file-name">{media.name}</span>
            <span className="ts-meta">
              {media.durationMs ? `${Math.round(media.durationMs / 1000)}s` : 'Local file'}
            </span>
          </>
        ) : (
          <span className="ts-hint">Drop an audio or video file here, or choose one.</span>
        )}
        <input
          ref={fileRef}
          className="ts-input"
          type="file"
          accept="audio/*,video/*"
          aria-label="Choose audio or video file"
          aria-describedby="ts-media-hint"
          disabled={disabled}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onFile(file);
            event.target.value = '';
          }}
        />
        <div className="ts-button-row">
          <button type="button" className="ts-button" onClick={() => void choose()} disabled={disabled}>
            {media ? 'Replace' : 'Choose media'}
          </button>
          {media ? (
            <button type="button" className="ts-button" onClick={onClear} disabled={disabled}>
              Clear
            </button>
          ) : null}
        </div>
      </div>
      <p id="ts-media-hint" className="ts-hint">Nothing is uploaded. The file is read only on this device.</p>
    </section>
  );
}
