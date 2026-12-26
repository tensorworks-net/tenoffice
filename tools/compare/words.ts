// Which words of two renderings of a document are the same word, and how far apart they are.
export interface Word {
  readonly text: string;
  readonly page: number;                   // from 0
  readonly x: number;                      // its left end
  readonly right: number;
  readonly y: number;                      // the line it stands on, from the top of the page
  readonly size: number;                   // of its font
}

// ---- which is which ----

export type Pair = readonly [ours: number, theirs: number];

// The two lists have their words in different orders, for one is in the order of the document and the other in the
// order that someone reads the page. A word that is where it should be needs no search. The others are recognized by the
// words around them; first those that only occur once in their surroundings, and then their neighbors.
export function matchWords(ours: readonly Word[], theirs: readonly Word[]): Pair[] {
  const pairOf = new Int32Array(ours.length).fill(-1), taken = new Uint8Array(theirs.length);
  const left = ours.map(({ text }) => normal(text)), right = theirs.map(({ text }) => normal(text));
  const pair = (i: number, j: number) => { pairOf[i] = j; taken[j] = 1; };
  const extend = (i: number, j: number, step: 1 | -1) => {
    for (i += step, j += step; left[i] !== undefined && left[i] === right[j] && pairOf[i]! < 0 && !taken[j]; i += step, j += step) pair(i, j);
  };

  const place = (word: Word, text: string) => `${word.page} ${Math.round(word.x)} ${Math.round(word.y)} ${text}`;
  const places = new Map(theirs.map((word, j) => [place(word, right[j]!), j]));
  for (const [i, word] of ours.entries()) {
    const j = places.get(place(word, left[i]!));
    if (j !== undefined && !taken[j]) pair(i, j);
  }

  for (const around of [2, 1, 0]) {
    // The word itself comes first, for where the list begins or ends its neighbors have the same surroundings.
    const context = (words: readonly string[], i: number) => [words[i], ...words.slice(Math.max(0, i - around), i + around + 1)].join(' ');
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
  places.sort((i, j) => words[i]!.page - words[j]!.page || Math.round(words[i]!.y) - Math.round(words[j]!.y) || words[i]!.x - words[j]!.x);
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

// Ligatures and full-width forms come out of a PDF as other characters than went in, and the letters of Hebrew and
// Arabic in the order they stand in on the page. So the order of those does not count.
function normal(text: string): string {
  const plain = text.normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
  return /[\u0590-\u08ff]/.test(plain) ? [...plain].sort().join('') : plain;
}

// Without bullets and other symbols. In a PDF of Office they have the code they have in their font (Wingdings), and ours are
// Unicode's or drawn as shapes, so that only the pictures can tell whether they are right.
export const withoutSymbols = (words: readonly Word[]): Word[] => words.flatMap((word) => {
  const text = word.text.replace(SYMBOLS, '');
  return !text ? [] : [text === word.text ? word : { ...word, text }];
});
const SYMBOLS = /(?![\x20-\x7e])[\p{Co}\p{So}\p{Sm}\ufe0f•·]/gu;

const distance = (a: Word, b: Word): number => Math.hypot(a.x - b.x, a.y - b.y);

// ---- how far apart ----

export interface TextResult {
  readonly words: number;                  // the reference's
  readonly missing: number;                // shares of them: not drawn by us,
  readonly extra: number;                  // drawn by us and not there,
  readonly page: number;                   // on the right page,
  readonly line: number;                   // and on the right line there
  readonly close: number;                  // and within a point of where it is there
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

// `forgiven`: so many points up or down cost nothing if all is moved by them. `dy` still says so.
export function compareWords(ours: readonly Word[], theirs: readonly Word[], forgiven = 0): TextResult {
  const pairs = matchWords(ours, theirs);
  const dy = quantile(pairs.flatMap(([i, j]) => (ours[i]!.page === theirs[j]!.page ? [ours[i]!.y - theirs[j]!.y] : [])), 0.5);
  const moved = Math.abs(dy ?? 0) <= forgiven ? dy ?? 0 : 0;
  const oursOf = new Map(pairs.map(([i, j]) => [j, ours[i]!]));
  const begins = lineStarts(theirs), beginsHere = lineStarts(ours);
  const apart: number[] = [], across: number[] = [];
  let page = 0, line = 0, close = 0, starts = 0, kept = 0;
  let first: Astray | undefined;
  for (const [j, their] of theirs.entries()) {
    const our = oursOf.get(j);
    const samePage = our?.page === their.page;
    const sameLine = samePage && Math.abs(our.y - moved - their.y) < their.size / 2;
    if (samePage) {
      const away = Math.hypot(our.x - their.x, our.y - moved - their.y);
      page++;
      if (away <= 1) close++;
      apart.push(away);
      across.push(our.x - their.x);
    }
    if (sameLine) line++;
    else first ??= { text: their.text, page: their.page + 1, at: [their.x, their.y], ours: our && [our.page + 1, our.x, our.y] };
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
    close: share(close, theirs.length),
    breaks: share(kept, starts),
    median: quantile(apart, 0.5), p95: quantile(apart, 0.95), dx: quantile(across, 0.5), dy,
    first,
  };
}

// The words with nothing to their left at the same height, but for a gap as between columns.
function lineStarts(words: readonly Word[]): Set<Word> {
  const starts = new Set<Word>();
  const pages = Map.groupBy(words, ({ page }) => page);
  for (const page of pages.values()) {
    const rows = [...page].sort((a, b) => a.y - b.y);
    for (let from = 0, to = 0; from < rows.length; from = to) {
      const { y, size } = rows[from]!, tolerance = Math.max(1, size * 0.4);
      do to++; while (to < rows.length && rows[to]!.y - y < tolerance);
      const row = rows.slice(from, to).sort((a, b) => a.x - b.x);
      for (const [i, word] of row.entries()) if (!i || word.x - row[i - 1]!.right > word.size * 2) starts.add(word);
    }
  }
  return starts;
}

export function quantile(values: readonly number[], part: number): number | undefined {
  const sorted = Float64Array.from(values).sort();
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] : undefined;
}
