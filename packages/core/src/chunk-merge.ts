import type { Segment } from './types.ts';

function normalize(text: string): string {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function normalizeCmp(text: string): string {
  return normalize(text).toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '');
}

/**
 * Merge chunk transcription results into a single timeline.
 * Each chunk's segments should have timestamps relative to chunk start (0-based);
 * `chunkStartMs` offsets them into media time.
 * Overlap dedupe is conservative: drops segments whose time window falls mostly
 * inside already-covered time and whose normalized text matches a recent segment.
 */
export function mergeChunkSegments(
  chunks: Array<{ chunkStartMs: number; overlapMs?: number; segments: Segment[] }>,
): Segment[] {
  const orderedChunks = [...chunks].sort((a, b) => a.chunkStartMs - b.chunkStartMs);
  const merged: Segment[] = [];

  for (const chunk of orderedChunks) {
    const offset = Math.max(0, Math.round(chunk.chunkStartMs));
    const overlapMs = Math.max(0, Math.round(chunk.overlapMs || 0));
    const overlapEnd = offset + overlapMs;

    const segs = [...(chunk.segments || [])]
      .filter((s) => normalize(s.text))
      .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

    for (const seg of segs) {
      const startMs = Math.max(0, Math.round(seg.startMs + offset));
      const endMs = Math.max(startMs + 1, Math.round(seg.endMs + offset));
      const text = normalize(seg.text);
      const cmp = normalizeCmp(text);
      if (!cmp) continue;

      // If segment starts inside overlap region, skip when it's a likely duplicate.
      if (startMs < overlapEnd && merged.length > 0) {
        const recent = merged.slice(-8);
        const dup = recent.find((m) => {
          const sameText = normalizeCmp(m.text) === cmp;
          const closeTime = Math.abs(m.startMs - startMs) <= overlapMs + 1500;
          const covered = startMs >= m.startMs - 250 && endMs <= m.endMs + 250;
          return sameText && (closeTime || covered);
        });
        if (dup) continue;
      }

      merged.push({
        ...seg,
        id: seg.id || `seg-${merged.length + 1}`,
        startMs,
        endMs,
        text,
      });
    }
  }

  return merged
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    .map((s, i) => ({ ...s, id: `seg-${i + 1}` }));
}
