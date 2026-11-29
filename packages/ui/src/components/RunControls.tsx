import { PlayIcon, StopIcon } from './Icons.tsx';

interface RunControlsProps {
  canStart: boolean;
  canCancel: boolean;
  cancelling: boolean;
  failed: boolean;
  hasModel: boolean;
  onStart: () => void;
  onCancel: () => void;
}

export function RunControls({
  canStart,
  canCancel,
  cancelling,
  failed,
  hasModel,
  onStart,
  onCancel,
}: RunControlsProps) {
  const startLabel = failed ? 'Retry' : 'Transcribe';
  const reason = !hasModel
    ? 'Install a model to begin.'
    : 'Select a media file and an installed model.';

  return (
    <section className="ts-card" aria-labelledby="ts-run-heading">
      <h2 id="ts-run-heading">4. Run</h2>
      <div className="ts-button-row">
        <button
          type="button"
          className="ts-button ts-button--primary"
          onClick={onStart}
          disabled={!canStart}
          title={canStart ? undefined : reason}
        >
          <PlayIcon aria-hidden="true" />
          {startLabel}
        </button>
        {canCancel || cancelling ? (
          <button
            type="button"
            className="ts-button ts-button--danger"
            onClick={onCancel}
            disabled={!canCancel}
          >
            <StopIcon aria-hidden="true" />
            {cancelling ? 'Cancelling…' : 'Cancel'}
          </button>
        ) : null}
      </div>
      <p className="ts-hint">
        {canStart ? 'Ctrl/Cmd+Enter to start, Esc to cancel, Ctrl/Cmd+S to export TXT.' : reason}
      </p>
    </section>
  );
}
