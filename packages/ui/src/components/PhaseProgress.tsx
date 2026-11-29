import type { JobStatus, ProgressPhase } from '@transcriptor/core';

const STEPS: ProgressPhase[] = ['probing', 'extracting', 'transcribing', 'merging'];

type ProgressStatus = JobStatus | 'idle' | 'cancelling';

interface PhaseProgressProps {
  status: ProgressStatus;
  phase: ProgressPhase | null;
  percent: number;
  detail: string;
  chunkIndex?: number;
  chunkTotal?: number;
  etaMs?: number;
}

function stepIndex(status: ProgressStatus): number {
  if (status === 'queued') return -1;
  if (status === 'done') return STEPS.length;
  if (status === 'error' || status === 'cancelled') return STEPS.length;
  const index = STEPS.indexOf(status as ProgressPhase);
  return index;
}

function formatEta(ms?: number): string {
  if (!ms || ms <= 0) return '';
  return `~${Math.max(1, Math.round(ms / 1000))}s left`;
}

export function PhaseProgress({
  status,
  phase,
  percent,
  detail,
  chunkIndex,
  chunkTotal,
  etaMs,
}: PhaseProgressProps) {
  const active = stepIndex(status);
  const announced = status === 'error' || status === 'cancelled'
    ? `${status}. ${detail || 'Temporary files cleaned up.'}`
    : status === 'done'
      ? 'Transcript ready.'
      : `${status}${detail ? `: ${detail}` : ''}`;

  return (
    <div className="ts-card" aria-label="Job progress">
      <div className="ts-progress-steps" aria-hidden="true">
        {STEPS.map((step, index) => (
          <span
            key={step}
            className="ts-step"
            data-active={status !== 'done' && status !== 'error' && status !== 'cancelled' && index === active}
            data-complete={index < active || status === 'done'}
          >
            {step}
          </span>
        ))}
      </div>
      <div
        className="ts-progress-track"
        role="progressbar"
        aria-label="Transcription progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <div className="ts-progress-fill" style={{ width: `${percent}%` }} />
      </div>
      <p className="ts-progress-meta">
        <span>
          {phase ? phase : status}
          {chunkTotal && chunkIndex ? ` · chunk ${chunkIndex}/${chunkTotal}` : ''}
        </span>
        <span>{percent}% {formatEta(etaMs)}</span>
      </p>
      <p className="ts-status-line" aria-live="polite">{announced}</p>
    </div>
  );
}
