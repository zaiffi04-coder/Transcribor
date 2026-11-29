import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeChunkSegments } from '../src/chunk-merge.ts';

test('mergeChunkSegments offsets chunk timestamps', () => {
  const merged = mergeChunkSegments([
    { chunkStartMs: 0, segments: [{ id: 'a', startMs: 0, endMs: 1000, text: 'Hello' }] },
    { chunkStartMs: 10000, segments: [{ id: 'b', startMs: 500, endMs: 1500, text: 'World' }] },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].startMs, 0);
  assert.equal(merged[1].startMs, 10500);
  assert.equal(merged[1].text, 'World');
});

test('mergeChunkSegments drops obvious overlap duplicates', () => {
  const merged = mergeChunkSegments([
    { chunkStartMs: 0, overlapMs: 2000, segments: [{ id: 'a', startMs: 8000, endMs: 9500, text: 'Overlap line' }] },
    { chunkStartMs: 8000, overlapMs: 2000, segments: [
      { id: 'b', startMs: 0, endMs: 1500, text: 'Overlap line' },
      { id: 'c', startMs: 2000, endMs: 3000, text: 'Next line' },
    ] },
  ]);
  assert.deepEqual(merged.map((s) => s.text), ['Overlap line', 'Next line']);
  assert.equal(merged[0].startMs, 8000);
  assert.equal(merged[1].startMs, 10000);
});
