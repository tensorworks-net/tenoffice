// The measures that tell how right a rendering is have to be right themselves.
import { expect, test } from 'vitest';
import { likeness, type Pixels } from '../tools/compare/pictures.ts';
import { scoreOf } from '../tools/compare/measure.ts';
import { compareWords, matchWords, type Word } from '../tools/compare/words.ts';

// Words of 30 points, ten to a line of 12 points, fifty lines to a page, in no order that repeats itself.
const PROSE = 'the quick brown fox jumps over the lazy dog and the cat sat on the mat while the rain in Spain fell mainly on the plain'.split(' ');
const words = (count: number, perLine = 10, move = 0): Word[] => Array.from({ length: count }, (_, i) => {
  const line = Math.floor(i / perLine), page = Math.floor(line / 50);
  const x = 72 + (i % perLine) * 35 + move, y = 72 + (line % 50) * 12;
  return { text: PROSE[Math.floor(Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 24)]!, page, x, y, right: x + 30, bottom: y + 11 };
});

test('the same words in the same places are all right', () => {
  expect(compareWords(words(1000), words(1000))).toMatchObject({ words: 1000, missing: 0, extra: 0, page: 1, line: 1, breaks: 1, median: 0, first: undefined });
});

test('a displacement is measured, with its direction', () => {
  expect(compareWords(words(1000, 10, 3), words(1000))).toMatchObject({ line: 1, median: 3, p95: 3, dx: 3, dy: 0 });
});

test('words are recognized when blocks of them come in another order', () => {
  const theirs = words(600);
  const ours = [...theirs.slice(400), ...theirs.slice(100, 400), ...theirs.slice(0, 100)];
  const result = compareWords(ours, theirs);
  expect(result.missing).toBe(0);
  expect(result.line).toBeGreaterThan(0.98);
});

test('one word that is missing does not shift the others', () => {
  const theirs = words(500), ours = theirs.toSpliced(100, 1);
  const result = compareWords(ours, theirs);
  expect(result).toMatchObject({ missing: 1 / 500, extra: 0, median: 0 });
  expect(result.line).toBeGreaterThan(0.99);
  expect(result.first).toMatchObject({ text: theirs[100]!.text, page: 1 });
});

test('lines that break elsewhere show in the line starts', () => {
  const result = compareWords(words(1000, 11), words(1000));
  expect(result.missing).toBe(0);
  expect(result.breaks).toBeLessThan(0.2);
  expect(result.line).toBeLessThan(0.3);
});

test('ligatures and invisible characters are the same word', () => {
  const at = { page: 0, x: 0, y: 0, right: 10, bottom: 10 };
  expect(matchWords([{ text: 'office', ...at }, { text: 'a\u00adb', ...at }], [{ text: 'oﬃce', ...at }, { text: 'ab', ...at }])).toEqual([[0, 0], [1, 1]]);
});

test('matching takes no more than a moment for a long document of the same few words', () => {
  const start = performance.now();
  matchWords(words(50_000, 11), words(50_000));
  expect(performance.now() - start).toBeLessThan(3000);
});

// ---- pictures ----

// White, with boxes on it.
function picture(boxes: readonly (readonly [x: number, y: number, width: number, height: number])[], color: readonly number[] = [0, 0, 0], paper = 255): Pixels {
  const width = 200, height = 200, data = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < data.length; i += 4) data.fill(paper, i, i + 3);
  for (const [left, top, across, down] of boxes) {
    for (let y = top; y < top + down; y++) for (let x = left; x < left + across; x++) data.set(color, (y * width + x) * 4);
  }
  return { width, height, data };
}
const TEXT = Array.from({ length: 200 }, (_, i) => [10 + (i % 20) * 9, 10 + Math.floor(i / 20) * 18, 5, 9] as const);

test('the same picture is wholly alike, and moved by a pixel nearly', () => {
  expect(likeness(picture(TEXT), picture(TEXT))).toBe(1);
  expect(likeness(picture(TEXT.map(([x, y, w, h]) => [x + 1, y, w, h])), picture(TEXT))).toBeGreaterThan(0.8);
});

test('text in the wrong lines and missing backgrounds are not alike', () => {
  expect(likeness(picture(TEXT.map(([x, y, w, h]) => [x, y + 9, w, h])), picture(TEXT))).toBeLessThan(0.4);
  expect(likeness(picture(TEXT), picture(TEXT, [255, 255, 255], 40))).toBeLessThan(0.3);
  expect(likeness(picture([]), picture(TEXT))).toBeLessThan(0.15);
});

test('an empty page is like an empty page', () => {
  expect(likeness(picture([]), picture([]))).toBe(1);
});

// ---- the score ----

test('a perfect document scores 100, and one with nothing of it 0', () => {
  expect(scoreOf({ pages: 20, expectedPages: 20, looks: [1, 1], text: compareWords(words(1000), words(1000)) })).toBe(100);
  expect(scoreOf({ pages: 0, expectedPages: 20, looks: [0, 0], text: compareWords([], words(1000)) })).toBe(0);
});
