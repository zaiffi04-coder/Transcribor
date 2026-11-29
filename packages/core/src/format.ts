import type { Segment, Transcript } from './types.ts';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

export function msToSrtTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${pad3(millis)}`;
}

export function msToVttTimestamp(ms: number): string {
  return msToSrtTimestamp(ms).replace(',', '.');
}

function normalizeText(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function toTxt(transcript: Transcript): string {
  return transcript.segments
    .map((s) => normalizeText(s.text))
    .filter(Boolean)
    .join('\n');
}

export function toSrt(transcript: Transcript): string {
  return transcript.segments
    .filter((s) => normalizeText(s.text))
    .map((s, i) => {
      const start = msToSrtTimestamp(s.startMs);
      const end = msToSrtTimestamp(Math.max(s.endMs, s.startMs + 1));
      return `${i + 1}\n${start} --> ${end}\n${normalizeText(s.text)}\n`;
    })
    .join('\n');
}

export function toVtt(transcript: Transcript): string {
  const body = transcript.segments
    .filter((s) => normalizeText(s.text))
    .map((s) => {
      const start = msToVttTimestamp(s.startMs);
      const end = msToVttTimestamp(Math.max(s.endMs, s.startMs + 1));
      return `${start} --> ${end}\n${normalizeText(s.text)}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${body}\n`;
}

export interface JsonExportOptions {
  /** Local paths are omitted by default; only enable for an explicit user opt-in. */
  includeMediaPath?: boolean;
}

export function toJson(transcript: Transcript, options: JsonExportOptions = {}): string {
  if (options.includeMediaPath) {
    return JSON.stringify(transcript, null, 2) + '\n';
  }
  const { mediaPath: _omitted, ...safeTranscript } = transcript;
  return JSON.stringify(safeTranscript, null, 2) + '\n';
}

export function formatTranscript(
  transcript: Transcript,
  format: 'txt' | 'srt' | 'vtt' | 'json',
  options?: JsonExportOptions,
): string {
  switch (format) {
    case 'txt': return toTxt(transcript);
    case 'srt': return toSrt(transcript);
    case 'vtt': return toVtt(transcript);
    case 'json': return toJson(transcript, options);
    default: {
      const exhaustive: never = format;
      throw new Error(`Unsupported format: ${exhaustive}`);
    }
  }
}

export function mergeSegments(segments: Segment[]): Segment[] {
  return [...segments]
    .filter((s) => normalizeText(s.text))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    .map((s, i) => ({
      ...s,
      id: s.id || `seg-${i + 1}`,
      startMs: Math.max(0, Math.round(s.startMs)),
      endMs: Math.max(0, Math.round(s.endMs)),
      text: normalizeText(s.text),
    }));
}
