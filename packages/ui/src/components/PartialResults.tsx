import type { Segment } from '@transcriptor/core';
import { formatTimestamp } from '../transcript-edit.ts';

interface PartialResultsProps {
  segments: Segment[];
  retained: boolean;
}

export function PartialResults({ segments, retained }: PartialResultsProps) {
  if (segments.length === 0) return null;

  return (
    <section className="ts-card" aria-labelledby="ts-partial-heading">
      <h2 id="ts-partial-heading">{retained ? 'Retained partial transcript' : 'Live transcript'}</h2>
      <div className="ts-segment-list" aria-live="off">
        {segments.map((segment) => (
          <div className="ts-segment-row" key={segment.id}>
            <span className="ts-timestamp">{formatTimestamp(segment.startMs)}</span>
            <p className="ts-segment-text">{segment.text}</p>
          </div>
        ))}
      </div>
      {retained ? <p className="ts-hint">Read-only. Start a new job to replace it.</p> : null}
    </section>
  );
}
