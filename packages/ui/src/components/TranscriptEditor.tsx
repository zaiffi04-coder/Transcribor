import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { toTxt, type Segment, type Transcript } from '@transcriptor/core';
import {
  mergeSegmentsAt,
  splitSegmentAt,
  updateSegmentText,
  formatTimestamp,
} from '../transcript-edit.ts';
import { CopyIcon, MergeIcon, SplitIcon } from './Icons.tsx';

interface TranscriptEditorProps {
  transcript: Transcript | null;
  fallbackSegments: Segment[];
  locked: boolean;
  regionRef?: RefObject<HTMLElement>;
  onChange: (transcript: Transcript) => void;
}

export function TranscriptEditor({
  transcript,
  fallbackSegments,
  locked,
  regionRef,
  onChange,
}: TranscriptEditorProps) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState(false);
  const localRef = useRef<HTMLElement>(null);
  const region = regionRef ?? localRef;

  const segments = transcript?.segments ?? fallbackSegments;
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return new Set<string>();
    return new Set(
      segments
        .filter((segment) => segment.text.toLowerCase().includes(needle))
        .map((segment) => segment.id),
    );
  }, [query, segments]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const canEdit = Boolean(transcript) && !locked;

  async function copyAll() {
    if (!transcript) return;
    try {
      await navigator.clipboard.writeText(toTxt(transcript));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="ts-card" aria-labelledby="ts-transcript-heading" ref={region} tabIndex={-1}>
      <h2 id="ts-transcript-heading">Transcript</h2>
      <div className="ts-editor-toolbar">
        <label className="ts-label" htmlFor="ts-search">Search</label>
        <input
          id="ts-search"
          className="ts-input"
          type="search"
          value={query}
          placeholder="Find in transcript"
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="button" className="ts-button" onClick={() => void copyAll()} disabled={!transcript}>
          <CopyIcon aria-hidden="true" />
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button
          type="button"
          className="ts-button"
          aria-pressed={editing}
          disabled={!canEdit}
          onClick={() => setEditing((previous) => !previous)}
        >
          {editing ? 'Done editing' : 'Edit'}
        </button>
        <button
          type="button"
          className="ts-button ts-icon-button"
          aria-label="Merge segment with next"
          title="Merge with next"
          disabled={!transcript || !editing || locked}
          onClick={() => transcript && onChange(mergeSegmentsAt(transcript, 0))}
        >
          <MergeIcon aria-hidden="true" />
        </button>
        <button
          type="button"
          className="ts-button ts-icon-button"
          aria-label="Split segment"
          title="Split selected segment"
          disabled={!transcript || !editing || locked}
          onClick={() => transcript && onChange(splitSegmentAt(transcript, 0))}
        >
          <SplitIcon aria-hidden="true" />
        </button>
      </div>
      {segments.length === 0 ? (
        <p className="ts-empty">No transcript yet. Choose media, select a model, then transcribe.</p>
      ) : (
        <div className="ts-segment-list">
          {segments.map((segment, index) => (
            <div
              className="ts-segment-row"
              key={segment.id}
              data-match={matches.has(segment.id)}
            >
              <span className="ts-timestamp">
                {formatTimestamp(segment.startMs)} to {formatTimestamp(segment.endMs)}
              </span>
              {editing && transcript ? (
                <textarea
                  className="ts-textarea"
                  aria-label={`Edit segment ${index + 1}`}
                  value={segment.text}
                  onChange={(event) => onChange(updateSegmentText(transcript, segment.id, event.target.value))}
                />
              ) : (
                <p className="ts-segment-text">{segment.text}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
