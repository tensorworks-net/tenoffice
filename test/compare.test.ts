// The measures that tell how right a rendering is have to be right themselves.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { likeness, type Pixels, strangeness } from '../tools/compare/pictures.ts';
import type { CorpusDocument } from '../tools/corpus/index.ts';
import { type Result, scoreOf, verdictOf } from '../tools/compare/measure.ts';
import { layOut } from '../tools/compare/ours.ts';
import { wordsOfPdf } from '../tools/compare/pdf-words.ts';
import { referenceName } from '../tools/compare/reference.ts';
import { keep, previous, summary } from '../tools/compare/report.ts';
import { varied } from '../tools/compare/sample.ts';
import { wordsOf } from '../tools/compare/scene-words.ts';
import { compareWords, matchWords, type Word, withoutSymbols } from '../tools/compare/words.ts';
import { toPdf } from '../src/core/paint/pdf.ts';
import type { Page } from '../src/core/paint/scene.ts';
import { textsIn, workbookOf } from '../src/sheets/layout/testing.ts';
import { canvas, fonts } from '../tools/environment.ts';
import { hasLabFonts } from '../tools/lab-fonts.ts';

test('a filename in the document is the one the reference program opened', () => {
  try {
    vi.stubEnv('AGAINST', 'office');
    expect(referenceName('1f656711', 'rtf')).toBe('1f656711.rtf');
    vi.stubEnv('AGAINST', undefined);
    expect(referenceName('1f656711', 'rtf')).toBe('doc.rtf');
  } finally { vi.unstubAllEnvs(); }
});

test.runIf(hasLabFonts)('only the Office comparison uses the Excel printer margins, which turn with the paper', async () => {
  const at = async (paper: number, landscape: boolean, margin: number, centered = false) => {
    const cells = { A1: { value: 'Ink', format: { align: { vertical: 'top' as const } } } };
    const margins = { top: margin, left: margin, bottom: 18, right: 18, header: 0, footer: 0 };
    const document = workbookOf({ cells, page: { paper, landscape, margins, centerVertically: centered } });
    const [page] = await layOut({ app: 'sheets', format: 'xlsx', document, warnings: [] }, 1);
    return textsIn(page!.scene)[0]!;
  };
  try {
    vi.stubEnv('AGAINST', 'office');
    for (const paper of [1, 5]) {
      const portrait = await at(paper, false, 0), landscape = await at(paper, true, 0);
      expect(portrait.y - landscape.y).toBeCloseTo(2.4);
      expect((await at(paper, false, 18)).x - portrait.x).toBeCloseTo(5.52);
      expect((await at(paper, true, 12, true)).y - (await at(paper, true, 7.2, true)).y).toBeCloseTo(1.44);
    }
    expect((await at(7, true, 0)).y - (await at(1, true, 0)).y).toBeCloseTo(2.16);
    vi.stubEnv('AGAINST', undefined);
    expect((await at(1, true, 18)).y - (await at(1, true, 0)).y).toBeCloseTo(18);
  } finally { vi.unstubAllEnvs(); }
});

test.runIf(hasLabFonts)('Excel on Letter reserves room at each margin and an extra dot when fitting columns', async () => {
  // Five Arial 10 columns of 76, 133, 140, 141 and 131 pixels use 4,040 dots at 99%.
  // Excel 2021 puts E on page two when the sides leave just ten dots for the edges.
  const at = async (left: number, right: number, fit = false) => {
    const margins = { left, right, top: 72, bottom: 72, header: 0, footer: 0 };
    const columns = { A: { width: 10.85546875 }, B: { width: 19 }, C: { width: 20 }, D: { width: 20.140625 }, E: { width: 18.7109375 } };
    const page = { paper: 1, margins, ...(fit ? { fitWidth: 1 } : { scale: 0.99 }) };
    const document = workbookOf({ cells: { A1: 'Start', E1: 'End' }, columns, page },
      { styles: { Normal: { format: { font: { font: { latin: 'Arial' }, size: 10 } } } } });
    const pages = await layOut({ app: 'sheets', format: 'xlsx', document, warnings: [] }, 2);
    const grid = pages[0]!.scene[0]!;
    return { count: pages.length, scale: grid.type === 'group' ? grid.transform?.[0] : undefined };
  };
  try {
    vi.stubEnv('AGAINST', 'office');
    expect(await at(72, 54)).toEqual({ count: 2, scale: 0.99 });
    expect(await at(71.88, 54.12)).toEqual({ count: 1, scale: 0.99 });
    expect(await at(72, 53.88)).toEqual({ count: 1, scale: 0.99 });
    expect(await at(72, 53.88, true)).toEqual({ count: 1, scale: 0.98 });
    expect(await at(72, 53.76, true)).toEqual({ count: 1, scale: 0.99 });
    vi.stubEnv('AGAINST', undefined);
    expect(await at(72, 54)).toEqual({ count: 1, scale: 0.99 });
  } finally { vi.unstubAllEnvs(); }
});

test.runIf(hasLabFonts)('the extra dot used to fit rows on the Excel printer is already in the title', async () => {
  // 41 Arial 10 rows of 84 dots on landscape Letter, also as 35 rows with six repeated at the top.
  const at = async (repeat: boolean, bottom: number) => {
    const names = repeat ? [{ name: '_xlnm.Print_Titles', formula: 'Sheet1!$1:$6', sheet: 'sheet1' }] : [];
    const margins = { left: 72, right: 72, top: 72, bottom, header: 0, footer: 0 };
    const cells = Object.fromEntries(Array.from({ length: repeat ? 35 : 41 }, (_, i) => ['A' + (i + 1), 'T']));
    const document = workbookOf({ cells, page: { paper: 1, landscape: true, margins, fitHeight: 1 } },
      { names, styles: { Normal: { format: { font: { font: { latin: 'Arial' }, size: 10 } } } } });
    const [page] = await layOut({ app: 'sheets', format: 'xlsx', document, warnings: [] }, 1);
    const grid = page!.scene[0]!;
    return grid.type === 'group' ? grid.transform?.[0] : undefined;
  };
  try {
    vi.stubEnv('AGAINST', 'office');
    expect(await at(false, 125.16)).toBe(0.81);
    expect(await at(false, 125.04)).toBe(0.82);
    expect(await at(true, 125.16)).toBe(0.82);
    expect(await at(true, 125.28)).toBe(0.81);
  } finally { vi.unstubAllEnvs(); }
});

// Words of 30 points, ten to a line of 12 points, fifty lines to a page, in no order that repeats itself.
const PROSE = 'the quick brown fox jumps over the lazy dog and the cat sat on the mat while the rain in Spain fell mainly on the plain'.split(' ');
const words = (count: number, perLine = 10, move = 0): Word[] => Array.from({ length: count }, (_, i) => {
  const line = Math.floor(i / perLine), page = Math.floor(line / 50);
  const x = 72 + (i % perLine) * 35 + move, y = 83 + (line % 50) * 12;
  return { text: PROSE[Math.floor(Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 24)]!, page, x, right: x + 30, y, size: 10 };
});

test('the same words in the same places are all right', () => {
  expect(compareWords(words(1000), words(1000))).toMatchObject({ words: 1000, missing: 0, extra: 0, page: 1, line: 1, breaks: 1, median: 0, first: undefined });
});

test('a displacement is measured, with its direction', () => {
  expect(compareWords(words(1000, 10, 3), words(1000))).toMatchObject({ line: 1, median: 3, p95: 3, dx: 3, dy: 0 });
});

test('what LibreOffice has higher as a whole can be forgiven', () => {
  const lower = words(1000).map((word) => ({ ...word, y: word.y + 2 }));
  expect(compareWords(lower, words(1000))).toMatchObject({ median: 2, close: 0, dy: 2 });
  expect(compareWords(lower, words(1000), 3)).toMatchObject({ median: 0, close: 1, dy: 2 });
  expect(compareWords(lower, words(1000), 1)).toMatchObject({ median: 2, close: 0, dy: 2 });
});

test('words are recognized when blocks of them come in another order', () => {
  const theirs = words(600);
  const ours = [...theirs.slice(400), ...theirs.slice(100, 400), ...theirs.slice(0, 100)];
  const result = compareWords(ours, theirs);
  expect(result.missing).toBe(0);
  expect(result.line).toBeGreaterThan(0.98);
});

test('only the same words are matched, also in a list of few', () => {
  const [a, b, c] = words(3).map((word, i) => ({ ...word, text: ['March', '2013', '1'][i]! }));
  expect(matchWords([a!, b!, c!], [c!, a!, b!].map((word) => ({ ...word, x: word.x + 9 })))).toEqual([[0, 1], [1, 2], [2, 0]]);
});

test('of many equal words those in the same place go together', () => {
  const theirs = words(100).map((word) => ({ ...word, text: '1' }));
  expect(compareWords(theirs.toReversed().slice(1), theirs)).toMatchObject({ missing: 1 / 100, p95: 0 });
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

test('symbols can be left out, whatever their code', () => {
  const [word] = words(1);
  const texts = ['\uf0ae', '\u26ab', '•', '\u{1f5f4}', '\u239f', '\uf0aeAgenda', 'a+b', '–', '12'].map((text) => ({ ...word!, text }));
  expect(withoutSymbols(texts).map(({ text }) => text)).toEqual(['Agenda', 'a+b', '–', '12']);
});

test('ligatures and invisible characters are the same word', () => {
  const at = { page: 0, x: 0, right: 10, y: 10, size: 10 };
  expect(matchWords([{ text: 'office', ...at }, { text: 'a\u00adb', ...at }], [{ text: 'oﬃce', ...at }, { text: 'ab', ...at }])).toEqual([[0, 0], [1, 1]]);
});

test('a Hebrew word is the same with its letters in the order of the page', () => {
  const [word] = words(1);
  expect(matchWords([{ ...word!, text: 'שלום' }], [{ ...word!, text: 'םולש' }])).toEqual([[0, 0]]);
});

test.runIf(hasLabFonts)('a word that reaches over the edge of the page is not looked for', () => {
  const at = (x: number, text: string) => ({ type: 'text', x, y: 50, text, width: 40, font: { family: 'Liberation Sans', size: 10 }, fill: { type: 'solid', color: [0, 0, 0, 1] } }) as const;
  const found = wordsOf([{ width: 200, height: 100, scene: [at(20, 'inside'), at(180, 'across'), at(300, 'outside')] }], { fonts, context: canvas(1, 1).context });
  expect(found.map(({ text }) => text)).toEqual(['inside']);
});

test.runIf(hasLabFonts)('words in a PDF are where they were drawn, on the lines they stand on', async () => {
  const at = (x: number, y: number, text: string, family = 'Carlito') => ({ type: 'text', x, y, text, width: 40, font: { family, size: 10 }, fill: { type: 'solid', color: [0, 0, 0, 1] } }) as const;
  const page: Page = { width: 200, height: 100, scene: [at(20, 30, 'two words'), at(100, 30, 'R&D', 'Liberation Sans'), { type: 'group', transform: [0, -1, 1, 0, 0, 100], items: [at(20, 30, 'upward')] }] };
  const found = await wordsOfPdf(toPdf([page], { fonts }), 1), expected = wordsOf([page], { fonts, context: canvas(1, 1).context });
  expect(found.map(({ text }) => text)).toEqual(['two', 'words', 'R&D', 'upward']);
  for (const [i, { x, y }] of expected.entries()) {
    expect(found[i]!.x).toBeCloseTo(x, 0);
    expect(found[i]!.y).toBeCloseTo(y, 1);
  }
});

test('matching takes no more than a moment for a long document of the same few words', () => {
  const start = process.cpuUsage();        // not the clock, for the machine may be busy with other things
  matchWords(words(50_000, 11), words(50_000));
  expect(process.cpuUsage(start).user / 1000).toBeLessThan(3000);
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

test('an empty page is like an empty page, and one of nearly the same color', () => {
  expect(likeness(picture([], [], 1), picture([], [], 0))).toBe(1);
  expect(likeness(picture([]), picture([]))).toBe(1);
});

test('nothing is strange about a small displacement, but about a missing line and another color', () => {
  const moved = (by: number) => picture(TEXT.map(([x, y, w, h]) => [x + by, y, w, h]));
  expect(strangeness(moved(1), picture(TEXT))).toBeLessThan(0.01);
  expect(strangeness(picture(TEXT.slice(0, -40)), picture(TEXT))).toBeGreaterThan(0.02);
  expect(strangeness(picture(TEXT), picture(TEXT.slice(0, -40)))).toBeGreaterThan(0.02);
  expect(strangeness(picture(TEXT, [200, 0, 0]), picture(TEXT))).toBeGreaterThan(0.1);
  expect(strangeness(picture([], [], 200), picture([]))).toBeGreaterThan(0.5);
});

test('with a larger reach only what is not there at all is strange', () => {
  const square = (x: number) => picture([[x, 50, 40, 40]]);
  expect(strangeness(square(57), square(50))).toBeGreaterThan(0.05);
  expect(strangeness(square(57), square(50), 5)).toBeLessThan(0.01);
  expect(strangeness(picture([]), square(50), 5)).toBeGreaterThan(0.5);
});

// ---- the score ----

const result = (more: Partial<Result> = {}): Result => ({
  sha256: 'a', path: 'a', format: 'docx', status: 'ok', score: 50, pages: 1, expectedPages: 1, size: true, strange: [0], text: compareWords(words(400), words(400)), ...more,
});

test('a document is the same, near or wrong', () => {
  expect(verdictOf(result())).toBe('same');
  expect(verdictOf(result({ text: compareWords(words(400, 10, 0.5), words(400)) }))).toBe('same');
  expect(verdictOf(result({ text: compareWords(words(400, 10, 2), words(400)) }))).toBe('near');
  expect(verdictOf(result({ strange: [0, 0.9], amiss: [0, 0.1] }))).toBe('near');
  expect(verdictOf(result({ strange: [0, 0.9], amiss: [0, 0.8] }))).toBe('wrong');
  expect(verdictOf(result({ pages: 2 }))).toBe('near');
  expect(verdictOf(result({ text: compareWords(words(300), words(400)) }))).toBe('wrong');
  expect(verdictOf(result({ status: 'crashed' }))).toBe('wrong');
});

test('a perfect document scores 100, and one with nothing of it 0', () => {
  expect(scoreOf({ pages: 20, expectedPages: 20, looks: [1, 1], text: compareWords(words(1000), words(1000)) })).toBe(100);
  expect(scoreOf({ pages: 0, expectedPages: 20, looks: [0, 0], text: compareWords([], words(1000)) })).toBe(0);
});

// ---- samples and runs ----

test('a run is compared with the last one of the same documents', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'compare-')), run = (...names: string[]) => names.map((sha256) => result({ sha256, reference: 'today' }));
  try {
    await keep(directory, '2026-01-01', run('a', 'b', 'c'));
    await keep(directory, '2026-01-02', run('c', 'd', 'e'));
    expect((await previous(directory, run('a', 'b', 'c')))?.name).toBe('2026-01-01');
    expect((await previous(directory, run('c', 'd')))?.name).toBe('2026-01-02');
    expect(await previous(directory, run('x', 'y'))).toBeUndefined();
    expect((await previous(directory, run('a'), '2026-01-02'))?.name).toBe('2026-01-02');
    expect(await previous(directory, [result({ reference: 'tomorrow' })])).toBeUndefined();
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('a run that measured in another way is named, but not compared with', () => {
  const then = { name: '2026-01-01', results: [result({ score: 40 })] };
  expect(summary([result({ time: { open: 1, layout: 1, paint: 1 } })], then)).toContain('Not compared with 2026-01-01');
  const since = (format: string) => summary([result({ format, time: { open: 1, layout: 1, paint: 1 } })], { ...then, measured: 'by the lines they stand on' });
  expect(since('docx')).not.toContain('Not compared');
  expect(since('xlsx')).toContain('Not compared');
});

test('a run whose measure was a little different is compared with, but not without a word', () => {
  const now = [result({ time: { open: 1, layout: 1, paint: 1 } })], then = { name: '2026-01-01', measured: 'by the lines they stand on', results: [result({ score: 40 })] };
  const measure = { words: 'b', pictures: 'c' }, said = (before?: Readonly<Record<string, string>>) => summary(now, { ...then, ...(before && { measure: before }) }, measure);
  expect(said(measure)).not.toContain('CAREFUL');
  expect(said({ words: 'a', pictures: 'c' })).toContain('changed since: words)');
  expect(said()).toContain('did not keep which it was');
});

test('a sample is the same each time, and has rare formats and small sources in it', () => {
  const document = (format: string, source: string, i: number): CorpusDocument => ({ path: `${source}/${i}.${format}`, sha256: ((i * 7919) % 100_003).toString(16).padStart(8, '0') + source + format, size: 1, format, app: 'word', source, license: '', flags: [] });
  const many = (count: number, format: string, source: string) => Array.from({ length: count }, (_, i) => document(format, source, i));
  const documents = [...many(9000, 'docx', 'large'), ...many(20, 'docx', 'small'), ...many(100, 'rtf', 'large')];
  const chosen = varied(documents).slice(0, 40);
  expect(varied(documents.toReversed()).slice(0, 40)).toEqual(chosen);
  expect(chosen.filter(({ format }) => format === 'rtf').length).toBeGreaterThanOrEqual(3);
  expect(chosen.filter(({ source }) => source === 'small').length).toBeGreaterThan(10);
});
