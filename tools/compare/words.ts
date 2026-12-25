// The words of our pages, the words of the reference's, which of them are the same word, and how far apart they are.
import type { Context } from '../../src/core/paint/canvas.ts';
import { cssFont } from '../../src/core/paint/canvas/text.ts';
import { transformRect } from '../../src/core/paint/bounds.ts';
import type { Fonts } from '../../src/core/fonts/fonts.ts';
import { IDENTITY, type Matrix, multiply, type Page, type Scene, type TextItem } from '../../src/core/paint/scene.ts';

export interface Word {
  readonly text: string;
  readonly page: number;                   // from 0
  readonly x: number;                      // the box: from its left top
  readonly y: number;
  readonly right: number;
  readonly bottom: number;                 // the baseline is above it by the font's descent
}

// ---- ours ----

// Measures as `pdftotext` does, from which the reference's words are: a box is as high as the font says it is.
export interface Measure {
  readonly fonts: Fonts;
  readonly context: Context;               // of any canvas
}

export function wordsOf(pages: readonly Page[], measure: Measure): Word[] {
  return pages.flatMap(({ scene }, page) => joined(pieces(scene, IDENTITY, measure)).map((word) => ({ ...word, page })));
}

// A stretch of text without a space in it, which may be only a part of a word.
interface Piece extends Omit<Word, 'page'> {
  readonly size: number;
  readonly upright: boolean;
}

function* pieces(scene: Scene, matrix: Matrix, measure: Measure): Generator<Piece> {
  for (const item of scene) {
    if (item.type === 'group') yield* pieces(item.items, item.transform ? multiply(matrix, item.transform) : matrix, measure);
    else if (item.type === 'text') yield* piecesOf(item, matrix, measure);
  }
}

function* piecesOf(item: TextItem, matrix: Matrix, { fonts, context }: Measure): Generator<Piece> {
  const { text, x, y, width, font, rtl, scale = 1, spacing = 0, wordSpacing = 0 } = item;
  const { ascent, descent } = fonts.metrics(font);
  context.font = cssFont(font, fonts);
  context.direction = rtl ? 'rtl' : 'ltr';
  const advance = (length: number) => {
    const start = text.slice(0, length);
    return length && context.measureText(start).width * scale + spacing * length + wordSpacing * (start.split(' ').length - 1);
  };
  const natural = advance(text.length) || 1;
  for (const { 0: word, index } of text.matchAll(/[^\s\u00a0\u200b]+/g)) {
    let from = (advance(index) / natural) * width, to = (advance(index + word.length) / natural) * width;
    if (rtl) [from, to] = [width - to, width - from];
    const box = transformRect(matrix, { x: x + from, y: y - ascent, width: to - from, height: ascent + descent });
    yield { text: word, x: box.x, y: box.y, right: box.x + box.width, bottom: box.y + box.height, size: ascent + descent, upright: matrix[1] === 0 };
  }
}

// A word whose letters differ in formatting comes in several pieces.
function joined(pieces: Iterable<Piece>): Omit<Word, 'page'>[] {
  const words: Omit<Word, 'page'>[] = [];
  let last: Piece | undefined;
  for (const piece of pieces) {
    if (last && last.upright && piece.upright && Math.abs(last.bottom - piece.bottom) < 0.3 * last.size) {
      const near = 0.08 * last.size;
      const after = Math.abs(piece.x - last.right) < near, before = Math.abs(last.x - piece.right) < near;
      if (after || before) {
        last = { ...last, text: last.text + piece.text, x: Math.min(last.x, piece.x), right: Math.max(last.right, piece.right), y: Math.min(last.y, piece.y), bottom: Math.max(last.bottom, piece.bottom) };
        words[words.length - 1] = last;
        continue;
      }
    }
    words.push(piece);
    last = piece;
  }
  return words;
}

// ---- which is which ----

export type Pair = readonly [ours: number, theirs: number];

// The two lists have their words in different orders, for one is in the order of the document and the other in the
// order that someone reads the page. So words are recognized by the words around them; first those that only occur
// once in their surroundings, and then their neighbors.
export function matchWords(ours: readonly Word[], theirs: readonly Word[]): Pair[] {
  const pairOf = new Int32Array(ours.length).fill(-1), taken = new Uint8Array(theirs.length);
  const left = ours.map(({ text }) => normal(text)), right = theirs.map(({ text }) => normal(text));
  const pair = (i: number, j: number) => { pairOf[i] = j; taken[j] = 1; };
  const extend = (i: number, j: number, step: 1 | -1) => {
    for (i += step, j += step; left[i] !== undefined && left[i] === right[j] && pairOf[i]! < 0 && !taken[j]; i += step, j += step) pair(i, j);
  };

  for (const around of [2, 1, 0]) {
    const context = (words: readonly string[], i: number) => words.slice(Math.max(0, i - around), i + around + 1).join(' ');
    const here = groups(left, (i) => pairOf[i]! < 0, context), there = groups(right, (j) => !taken[j], context);
    const found: Pair[] = [];
    for (const [key, places] of here) {
      const others = there.get(key);
      if (others?.length !== places.length) continue;
      if (places.length > 1) { inPlaceOrder(places, ours); inPlaceOrder(others, theirs); }
      places.forEach((i, n) => found.push([i, others[n]!]));
    }
    for (const [i, j] of found) if (pairOf[i]! < 0 && !taken[j]) pair(i, j);
    for (const [i, j] of found) if (pairOf[i] === j) { extend(i, j, 1); extend(i, j, -1); }
  }

  // What is left has its like more often on one side than on the other: the nearest ones go together.
  const rest = groups(right, (j) => !taken[j], (words, j) => words[j]!);
  for (let i = 0; i < ours.length; i++) {
    if (pairOf[i]! >= 0) continue;
    const candidates = rest.get(left[i]!);
    if (!candidates) continue;
    let best = -1, least = Infinity;
    for (const [n, j] of candidates.slice(0, 200).entries()) {
      const apart = distance(ours[i]!, theirs[j]!) + Math.abs(ours[i]!.page - theirs[j]!.page) * 1e4;
      if (apart < least) [best, least] = [n, apart];
    }
    if (best >= 0) pair(i, candidates.splice(best, 1)[0]!);
  }
  return [...pairOf].flatMap((j, i) => (j >= 0 ? [[i, j] as const] : []));
}

const inPlaceOrder = (places: number[], words: readonly Word[]): void => {
  places.sort((i, j) => words[i]!.page - words[j]!.page || Math.round(words[i]!.bottom) - Math.round(words[j]!.bottom) || words[i]!.x - words[j]!.x);
};

function groups(words: readonly string[], free: (i: number) => boolean, key: (words: readonly string[], i: number) => string): Map<string, number[]> {
  const result = new Map<string, number[]>();
  for (let i = 0; i < words.length; i++) {
    if (!free(i)) continue;
    const name = key(words, i), places = result.get(name);
    if (places) places.push(i);
    else result.set(name, [i]);
  }
  return result;
}

// Ligatures and full-width forms come out of a PDF as other characters than went in.
const normal = (text: string): string => text.normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');

const distance = (a: Word, b: Word): number => Math.hypot(a.x - b.x, a.bottom - b.bottom);

// ---- how far apart ----

export interface TextResult {
  readonly words: number;                  // the reference's
  readonly missing: number;                // shares of them: not drawn by us,
  readonly extra: number;                  // drawn by us and not there,
  readonly page: number;                   // on the right page,
  readonly line: number;                   // and on the right line there
  readonly breaks: number;                 // of the words that begin a line, the share that does with us
  readonly median?: number;                // distance in points of the words on the right page
  readonly p95?: number;
  readonly dx?: number;                    // the median of how much further right and down ours are
  readonly dy?: number;
  readonly first?: Astray;                 // where it begins to go wrong
}

export interface Astray {
  readonly text: string;
  readonly page: number;                   // from 1
  readonly at: readonly [x: number, y: number];
  readonly ours?: readonly [page: number, x: number, y: number]; // absent: not there at all
}

export function compareWords(ours: readonly Word[], theirs: readonly Word[]): TextResult {
  const pairs = matchWords(ours, theirs);
  const oursOf = new Map(pairs.map(([i, j]) => [j, ours[i]!]));
  const begins = lineStarts(theirs), beginsHere = lineStarts(ours);
  const apart: number[] = [], across: number[] = [], down: number[] = [];
  let page = 0, line = 0, starts = 0, kept = 0;
  let first: Astray | undefined;
  for (const [j, their] of theirs.entries()) {
    const our = oursOf.get(j);
    const samePage = our?.page === their.page;
    const sameLine = samePage && Math.abs(our.bottom - their.bottom) < (their.bottom - their.y) / 2;
    if (samePage) {
      page++;
      apart.push(distance(our, their));
      across.push(our.x - their.x);
      down.push(our.bottom - their.bottom);
    }
    if (sameLine) line++;
    else first ??= { text: their.text, page: their.page + 1, at: [their.x, their.bottom], ours: our && [our.page + 1, our.x, our.bottom] };
    if (begins.has(their)) {
      starts++;
      if (our && beginsHere.has(our)) kept++;
    }
  }
  const share = (count: number, of: number) => (of ? count / of : 1);
  return {
    words: theirs.length,
    missing: share(theirs.length - pairs.length, theirs.length),
    extra: ours.length ? (ours.length - pairs.length) / ours.length : 0,
    page: share(page, theirs.length),
    line: share(line, theirs.length),
    breaks: share(kept, starts),
    median: quantile(apart, 0.5), p95: quantile(apart, 0.95), dx: quantile(across, 0.5), dy: quantile(down, 0.5),
    first,
  };
}

// The words with nothing to their left at the same height, but for a gap as between columns.
function lineStarts(words: readonly Word[]): Set<Word> {
  const starts = new Set<Word>();
  const pages = Map.groupBy(words, ({ page }) => page);
  for (const page of pages.values()) {
    const rows = [...page].sort((a, b) => a.bottom - b.bottom);
    for (let from = 0, to = 0; from < rows.length; from = to) {
      const { y, bottom } = rows[from]!, tolerance = Math.max(1, (bottom - y) * 0.4);
      while (to < rows.length && rows[to]!.bottom - bottom < tolerance) to++;
      const row = rows.slice(from, to).sort((a, b) => a.x - b.x);
      for (const [i, word] of row.entries()) if (!i || word.x - row[i - 1]!.right > (word.bottom - word.y) * 2) starts.add(word);
    }
  }
  return starts;
}

export function quantile(values: readonly number[], part: number): number | undefined {
  const sorted = Float64Array.from(values).sort();
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] : undefined;
}
