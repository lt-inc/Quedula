import { expect, test } from '@playwright/test';
import { MAX_TRANSCRIPT_BYTES, transcriptMoments } from '../src/lib/clip-transcript';

test('SRT: keep a full opening question and response, rounding out to whole seconds', () => {
  const subs = '\uFEFF1\r\n00:00:02,410 --> 00:00:05,100\r\nПочему это работает?\r\n\r\n' +
    '2\r\n00:00:05,200 --> 00:00:13,010\r\nПотому что\r\nвсё готово.\r\n';
  expect(transcriptMoments(subs, 15, 20)).toEqual([{
    start: 2, end: 14, signal: 'transcript', title: 'Почему это работает?',
    excerpt: 'Почему это работает? Потому что всё готово.',
  }]);
});

test('VTT: ignore metadata and markup, handle identifiers, settings, pauses and duplicate passages', () => {
  const subs = [
    'WEBVTT - sample\nKind: captions\nLanguage: en',
    'NOTE do not include\n00:00.000 --> 00:05.000\nIgnore this note.',
    '00:20.050 --> 00:25.780\nThe first topic.',
    'intro\n00:00.500 --> 00:05.000 align:start line:10%\n<v Jane>The <b>first</b> topic.',
    '00:12.000 --> 00:15.800\nSeparate thought!',
  ].join('\n\n');
  const clips = transcriptMoments(subs, 30, 30);
  expect(clips).toHaveLength(2);
  expect(clips.map(c => c.title).sort()).toEqual(['Separate thought!', 'The first topic.']);
  expect(clips.every(c => c.end - c.start <= 6)).toBe(true);
});

test('reject invalid, empty, oversized and out-of-range cues instead of clipping the text', () => {
  for (const timing of [
    '00:61.000 --> 00:64.000', '02:00:01,000 --> 02:00:04,000', '-1:00.000 --> 00:03.000',
    '00:05.000 --> 00:02.000', '00:05.000 --> 00:05.000', '00:00.001 --> 00:15.001',
    '00:14.000 --> 00:15.001 garbage', '00:58.000 --> 01:00.001',
  ]) expect(transcriptMoments(timing + '\nNot a clip.', 15, 60)).toEqual([]);
  const timing = '00:00.990 --> 00:02.001\n';
  expect(transcriptMoments(timing, 15, 60)).toEqual([]);
  expect(transcriptMoments(timing + 'я'.repeat(MAX_TRANSCRIPT_BYTES / 2), 15, 60)).toEqual([]);
  for (const [length, duration] of [[61, 60], [0, 60], [15, NaN], [15, 3601], [15, 2.5]]) {
    expect(transcriptMoments(timing + 'Text', length, duration)).toEqual([]);
  }
});

test('deterministic, diverse, bounded clips even on contiguous captions', () => {
  const time = (sec: number) => new Date(sec * 1000).toISOString().slice(11, 23);
  const subs = Array.from({ length: 60 }, (_, i) =>
    time(6 * i) + ' --> ' + time(6 * (i + 1)) + '\n' + 'Topic ' + i + '.').join('\n\n');
  const clips = transcriptMoments(subs, 15, 360);
  expect(clips).toEqual(transcriptMoments(subs, 15, 360));
  expect(clips).toHaveLength(5);
  expect(new Set(clips.map(c => Math.floor(c.start / 72))).size).toBe(5);
  for (const clip of clips) {
    expect(clip.end - clip.start).toBe(12);
    expect(clips.every(other => other === clip || other.end <= clip.start || other.start >= clip.end)).toBe(true);
  }
  const [last] = transcriptMoments('00:59:59,550 --> 01:00:00,000\n' + '📽Film'.repeat(50), 15, 3600);
  expect(last).toMatchObject({ start: 3599, end: 3600 });
  expect(last.title.length).toBeLessThanOrEqual(32);
  expect(last.excerpt.length).toBeLessThanOrEqual(160);
  expect(() => encodeURIComponent(last.title + last.excerpt)).not.toThrow();
});

test('overlapping speakers stay together; decline a cluster longer than the trim', () => {
  const subs = [
    '00:02.000 --> 00:10.800\nMain track.',
    '00:06.200 --> 00:08.000\nAnother voice.',
    '00:09.200 --> 00:13.050\nLast speaker.',
  ].join('\n\n');
  expect(transcriptMoments(subs, 15, 20)).toEqual([
    expect.objectContaining({ start: 2, end: 14, excerpt: 'Main track. Another voice. Last speaker.' }),
  ]);
  expect(transcriptMoments(subs, 10, 20)).toEqual([]);
});

test('prefer integer seams, with a rounding fallback for adjacent non-overlapping cues', () => {
  const rolling = '00:00.400 --> 00:09.100\nFirst segment.\n\n00:09.100 --> 00:17.900\nSecond part.';
  const separate = '\n\n00:22.000 --> 00:24.000\nClean break.';
  expect(transcriptMoments(rolling + separate, 15, 30).map(m => m.title)).toEqual(['Clean break.']);
  expect(transcriptMoments(rolling, 15, 30)).toEqual([
    expect.objectContaining({ start: 0, end: 10, title: 'First segment.' }),
  ]);
});
