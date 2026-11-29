import test from 'node:test';
import assert from 'node:assert/strict';
import { msToSrtTimestamp, msToVttTimestamp, toSrt, toVtt, toTxt, toJson, mergeSegments } from '../src/format.ts';
import type { Transcript } from '../src/types.ts';

const transcript: Transcript = {
  jobId: 'job-1',
  mediaName: 'sample.mp4',
  mediaPath: '/Users/alice/private/sample.mp4',
  modelId: 'whisper-base',
  createdAt: '2026-01-01T00:00:00.000Z',
  segments: [
    { id: '1', startMs: 0, endMs: 1530, text: 'Hello world' },
    { id: '2', startMs: 1530, endMs: 3200, text: 'This is a test' },
  ],
};

test('SRT timestamp formatting', () => {
  assert.equal(msToSrtTimestamp(0), '00:00:00,000');
  assert.equal(msToSrtTimestamp(3723456), '01:02:03,456');
});

test('VTT timestamp formatting', () => {
  assert.equal(msToVttTimestamp(3723456), '01:02:03.456');
});

test('SRT export', () => {
  const srt = toSrt(transcript);
  assert.match(srt, /1\n00:00:00,000 --> 00:00:01,530\nHello world/);
  assert.match(srt, /2\n00:00:01,530 --> 00:00:03,200\nThis is a test/);
});

test('VTT export', () => {
  const vtt = toVtt(transcript);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.match(vtt, /00:00:00.000 --> 00:00:01.530\nHello world/);
});

test('TXT export', () => {
  assert.equal(toTxt(transcript), 'Hello world\nThis is a test');
});

test('JSON export omits local media path by default', () => {
  const json = toJson(transcript);
  const parsed = JSON.parse(json);
  assert.equal(parsed.jobId, 'job-1');
  assert.equal(parsed.segments.length, 2);
  assert.equal('mediaPath' in parsed, false);
});

test('JSON export includes media path only with explicit opt-in', () => {
  const parsed = JSON.parse(toJson(transcript, { includeMediaPath: true }));
  assert.equal(parsed.mediaPath, '/Users/alice/private/sample.mp4');
});

test('mergeSegments sorts and normalizes', () => {
  const merged = mergeSegments([
    { id: '', startMs: 2000, endMs: 3000, text: '  Second  ' },
    { id: '', startMs: 0, endMs: 1000, text: 'First' },
    { id: '', startMs: 1000, endMs: 2000, text: '   ' },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].text, 'First');
  assert.equal(merged[1].id, 'seg-2');
});
