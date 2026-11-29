import type { Segment, Transcript } from '@transcriptor/core';

function clean(text: string): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

export function updateSegmentText(transcript: Transcript, id: string, text: string): Transcript {
  return {
    ...transcript,
    segments: transcript.segments.map((segment) =>
      segment.id === id ? { ...segment, text: clean(text) } : segment,
    ),
  };
}

export function mergeSegmentsAt(transcript: Transcript, index: number): Transcript {
  const current = transcript.segments[index];
  const next = transcript.segments[index + 1];
  if (!current || !next) return transcript;

  const merged: Segment = {
    id: current.id || `seg-${index + 1}`,
    startMs: Math.min(current.startMs, next.startMs),
    endMs: Math.max(current.endMs, next.endMs),
    text: clean(`${current.text} ${next.text}`),
  };

  const segments = [...transcript.segments];
  segments.splice(index, 2, merged);
  return { ...transcript, segments };
}

export function splitSegmentAt(transcript: Transcript, index: number): Transcript {
  const segment = transcript.segments[index];
  if (!segment) return transcript;

  const text = clean(segment.text);
  if (text.length < 4) return transcript;

  let midpoint = Math.floor(text.length / 2);
  const space = text.lastIndexOf(' ', midpoint);
  if (space > 0 && space < text.length - 1) midpoint = space;

  const left = clean(text.slice(0, midpoint));
  const right = clean(text.slice(midpoint));
  if (!left || !right) return transcript;

  const span = Math.max(1, segment.endMs - segment.startMs);
  const splitMs = Math.round(segment.startMs + span / 2);
  const first: Segment = { ...segment, endMs: splitMs, text: left };
  const second: Segment = {
    ...segment,
    id: `${segment.id}-b-${Date.now().toString(36)}`,
    startMs: splitMs,
    endMs: Math.max(splitMs + 1, segment.endMs),
    text: right,
  };

  const segments = [...transcript.segments];
  segments.splice(index, 1, first, second);
  return { ...transcript, segments };
}

export function formatTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const minutes = Math.floor(safe / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
}

function redact(text: string): string {
  return text
    .replace(/(?:[A-Za-z]:)?[\\/][^\s'"]+/g, '<path>')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<email>');
}

export function describeError(error: unknown): { message: string; code?: string } {
  if (error instanceof Error) {
    const match = error.message.match(/^\[?([A-Z_]+)\]?\s*:\s*(.*)$/);
    if (match) return { code: match[1], message: redact(match[2]) || match[1] };
    return { message: redact(error.message) };
  }
  return { message: 'Something went wrong. Please try again.' };
}
