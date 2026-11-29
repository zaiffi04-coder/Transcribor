import test from 'node:test';
import assert from 'node:assert/strict';
import type { Transcript } from '@transcriptor/core';
import { describeError, formatTimestamp, mergeSegmentsAt, splitSegmentAt, updateSegmentText } from '../src/transcript-edit.ts';

const transcript: Transcript = {
  jobId: 'job-1',
  mediaName: 'clip.mp4',
  modelId: 'base-q5_1',
  createdAt: '2026-01-01T00:00:00.000Z',
  segments: [
    { id: 'a', startMs: 0, endMs: 2000, text: 'Hello world' },
    { id: 'b', startMs: 2000, endMs: 4000, text: 'Second line' },
  ],
};

test('updateSegmentText normalizes whitespace', () => {
  const next = updateSegmentText(transcript, 'a', '  Hello   there  ');
  assert.equal(next.segments[0].text, 'Hello there');
  assert.equal(next.segments[1].text, 'Second line');
});

test('mergeSegmentsAt combines adjacent segments', () => {
  const next = mergeSegmentsAt(transcript, 0);
  assert.equal(next.segments.length, 1);
  assert.equal(next.segments[0].text, 'Hello world Second line');
  assert.equal(next.segments[0].startMs, 0);
  assert.equal(next.segments[0].endMs, 4000);
});

test('splitSegmentAt divides text and timestamp', () => {
  const next = splitSegmentAt(transcript, 0);
  assert.equal(next.segments.length, 3);
  assert.equal(next.segments[0].text, 'Hello');
  assert.equal(next.segments[1].text, 'world');
  assert.equal(next.segments[1].startMs, next.segments[0].endMs);
});

test('splitSegmentAt ignores very short segments', () => {
  const short: Transcript = { ...transcript, segments: [{ id: 'x', startMs: 0, endMs: 10, text: 'Hi' }] };
  assert.equal(splitSegmentAt(short, 0), short);
});

test('formatTimestamp is stable', () => {
  assert.equal(formatTimestamp(0), '00:00.0');
  assert.equal(formatTimestamp(61450), '01:01.4');
});

test('describeError redacts paths and reads codes', () => {
  assert.deepEqual(describeError(new Error('EIO: failed at /home/user/private.mp4')), {
    code: 'EIO',
    message: 'failed at <path>',
  });
  const redacted = describeError(new Error('failed at C:\\Users\\secret\\clip.mp4'));
  assert.equal(redacted.message.includes('secret'), false);
  assert.equal(describeError('nope').message, 'Something went wrong. Please try again.');
});
