// The text of a Word file and what says how it looks: that every character has its place in a page of formatting for
// characters and in one for paragraphs, that paragraphs end as they should, and that the cells and rows of tables add up
// ([MS-DOC] 2.4, 2.8.35, 2.9.33, 2.9.174).
import { STORIES, stretches, type DocStreams, type Fib, type Story, type Tell } from './fib.ts';
import { CODE, KIND, NAME, kindOf, i32, modifications, u16, u32, wrongValue, type Modification } from './values.ts';

interface Run {
  readonly start: number;                  // in bytes of the stream
  readonly end: number;
  readonly style: number;                  // only of paragraphs
  readonly look: readonly Modification[];
}
export interface Para {
  readonly from: number;                   // in characters of all the texts
  readonly end: number;                    // that of the mark
  readonly mark: number;
  readonly style: number;
  readonly look: readonly Modification[];
  readonly depth: number;
}
export interface TextOf {
  readonly length: number;
  readonly paragraphs: readonly Para[];
  char(at: number): number;
  look(at: number): readonly Modification[];
  isSpecial(at: number): boolean;
  readonly start: Readonly<Record<Story, number>>;
}

const PAGE = 512, WIDE = 2;
const lastOf = (look: readonly Modification[], code: number | undefined): Uint8Array | undefined => look.findLast((one) => one.code === code)?.value;
export const isOn = (look: readonly Modification[], name: string): boolean => (lastOf(look, CODE[name])?.[0] ?? 0) !== 0;
export const valueOf = (look: readonly Modification[], name: string): Uint8Array | undefined => lastOf(look, CODE[name]);

// The last one that begins at or before a place, or -1.
function before<T>(sorted: readonly T[], place: number, at: (one: T) => number): number {
  let low = 0, high = sorted.length;
  while (low < high) { const middle = (low + high) >> 1; if (at(sorted[middle]!) <= place) low = middle + 1; else high = middle; }
  return low - 1;
}

export function checkLook(data: Uint8Array, kinds: readonly number[], where: string, tell: Tell): readonly Modification[] {
  const { list, isWhole } = modifications(data);
  if (!isWhole) tell('A list of modifications is cut off', where);
  for (const one of list) {
    const wrong = wrongValue(one);
    if (wrong) tell('A modification has a value that it may not have', wrong);
    if (!kinds.includes(kindOf(one.code))) tell('A modification of another kind stands here', `${NAME.get(one.code) ?? one.code.toString(16)} in ${where}`);
  }
  return list;
}

export function checkText(streams: DocStreams, fib: Fib, tell: Tell): TextOf {
  const { main, data } = streams, { lengths } = fib;

  // ---- pieces ----
  const pieces = fib.part('pieces'), extras: (readonly Modification[])[] = [];
  let at = 0;
  for (; pieces[at] === 1; at += 3 + u16(pieces, at + 1)) {
    if (u16(pieces, at + 1) > 0x3fa2) tell('The modifications of a piece are too long', u16(pieces, at + 1));
    extras.push(checkLook(pieces.subarray(at + 3, at + 3 + u16(pieces, at + 1)), [KIND.paragraph, KIND.character, KIND.table, KIND.picture, KIND.section], 'a piece', tell));
  }
  if (pieces[at] !== 2) tell('The table of pieces does not begin with 2', pieces[at]);
  if (at + 5 + u32(pieces, at + 1) !== pieces.length) tell('The table of pieces has another length than it says');
  const { positions, entries } = stretches(pieces.subarray(at + 5, at + 5 + u32(pieces, at + 1)), 8, 'pieces', tell);
  const others = STORIES.slice(1).reduce((sum, story) => sum + lengths[story], 0), whole = lengths.main + others + (others ? 1 : 0), length = positions.at(-1) ?? 0;
  if (positions[0]) tell('The first piece does not begin at 0', positions[0]);
  if (length !== whole) tell('The pieces do not add up to the text', `${length} for ${whole}`);
  const characters = new Uint16Array(length), places = new Uint32Array(length), sizes = new Uint8Array(length);
  entries.forEach((entry, i) => {
    const raw = u32(entry, 2), size = raw & 0x40000000 ? 1 : WIDE, from = size === 1 ? (raw & 0x3fffffff) / 2 : raw & 0x3fffffff, start = positions[i]!, count = positions[i + 1]! - start;
    if (u16(entry) & 4) tell('fDirty is set in a piece');
    if (from + count * size > Math.min(main.length, fib.used)) tell('A piece goes beyond the end of the text');
    if (u16(entry, 6) & 1 && (u16(entry, 6) >> 1) >= extras.length) tell('A piece has modifications that are not there');
    for (let k = 0; k < count; k++) {
      places[start + k] = from + k * size;
      sizes[start + k] = size;
      characters[start + k] = size === 1 ? main[from + k] ?? 0 : u16(main, from + k * 2);
    }
    if (u16(entry) & 1 && characters.subarray(start, start + count).includes(13)) tell('A piece says that it has no paragraph mark and has one');
  });

  // ---- pages of formatting ----
  const further = (look: readonly Modification[]): readonly Modification[] => {
    const index = look.findIndex(({ code }) => code === CODE.PHugePapx || code === CODE.PTableProps);
    if (index < 0) return look;
    const from = u32(look[index]!.value), size = u16(data, from);
    if (from + 2 + size > data.length || size < 10) { tell('A paragraph refers to modifications that are not in the data stream', `${size} at ${from} of ${data.length}`); return look; }
    if (size > 0x3fa2) tell('The modifications of a paragraph in the data stream are too long', size);
    return [...look.slice(0, index), ...checkLook(data.subarray(from + 2, from + 2 + size), [KIND.paragraph, KIND.table], 'the data stream', tell)];
  };
  const pagesOf = (name: 'characters' | 'paragraphs'): Run[] => {
    const isParagraphs = name === 'paragraphs', { positions: borders, entries: pages } = stretches(fib.part(name), 4, `pages of ${name}`, tell), runs: Run[] = [];
    pages.forEach((entry, i) => {
      const from = (u32(entry) & 0x3fffff) * PAGE, page = main.subarray(from, from + PAGE), count = page[PAGE - 1] ?? 0, most = isParagraphs ? 0x1d : 0x65, item = isParagraphs ? 13 : 1, items = (count + 1) * 4;
      if (page.length < PAGE || !count || count > most) { tell(`A page of ${name} is not there or holds too many or none`, `${count} at ${from}`); return; }
      const limits = Array.from({ length: count + 1 }, (_, k) => u32(page, k * 4));
      if (limits.some((limit, k) => k > 0 && limit <= limits[k - 1]!)) tell(`The borders in a page of ${name} are not in order`);
      if (limits[0] !== borders[i] || limits[count] !== borders[i + 1]) tell(`A page of ${name} covers something else than its list says`, `${limits[0]}–${limits[count]} for ${borders[i]}–${borders[i + 1]}`);
      for (let k = 0; k < count; k++) {
        const start = page[items + k * item]! * 2;
        let look: readonly Modification[] = [], style = 0;
        if (start) {
          const isShort = isParagraphs && page[start] === 0, first = page[isShort ? start + 1 : start]!, begin = start + (isShort ? 2 : 1), size = isParagraphs ? first * 2 - (isShort ? 0 : 1) : first;
          if (start < items + count * item || begin + size > PAGE - 1) tell(`Formatting lies outside its page of ${name}`, `${start}+${size}`);
          if (isParagraphs) style = u16(page, begin);
          look = checkLook(page.subarray(begin + (isParagraphs ? 2 : 0), begin + size), isParagraphs ? [KIND.paragraph, KIND.table] : [KIND.character], `a page of ${name}`, tell);
        } else if (isParagraphs) tell('A paragraph has no formatting at all');
        runs.push({ start: limits[k]!, end: limits[k + 1]!, style, look: isParagraphs ? further(look) : look });
      }
    });
    if (runs.some((run, i) => i > 0 && run.start < runs[i - 1]!.end)) tell(`The pages of ${name} overlap`);
    return runs;
  };
  const looks = pagesOf('characters'), layouts = pagesOf('paragraphs');
  const runAt = (runs: readonly Run[], place: number): Run | undefined => { const run = runs[before(runs, place, ({ start }) => start)]; return run && place < run.end ? run : undefined; };

  // ---- every character and every paragraph ----
  let isLost = { characters: false, paragraphs: false }, from = 0, look: Run | undefined, layout: Run | undefined;
  const paragraphs: Para[] = [];
  for (let position = 0; position < length; position++) {
    const place = places[position]!, mark = characters[position]!;
    if (!look || place < look.start || place >= look.end) look = runAt(looks, place);
    if (!layout || place < layout.start || place >= layout.end) layout = runAt(layouts, place);
    if (!look) isLost = { ...isLost, characters: true };
    if (!layout) { isLost = { ...isLost, paragraphs: true }; continue; }
    const isEnd = place + sizes[position]! >= layout.end;
    if ((mark === 13 || mark === 7) && !isEnd) tell('A paragraph goes on after its mark', `character ${mark}`);
    if (!isEnd) continue;
    if (![7, 12, 13].includes(mark)) tell('A paragraph ends without a mark', `character ${mark}`);
    const isInTable = isOn(layout.look, 'PFInTable'), given = valueOf(layout.look, 'PItap'), change = valueOf(layout.look, 'PDtap');
    const depth = (given ? i32(given) : isInTable ? 1 : 0) + (change ? i32(change) : 0);
    if (depth > 0 && !isInTable) tell('A paragraph has a depth in tables and is not in one');
    if (depth < 0) tell('A paragraph has less than no depth in tables');
    paragraphs.push({ from, end: position, mark, style: layout.style, look: layout.look, depth });
    from = position + 1;
  }
  if (isLost.characters) tell('Characters are in no page of formatting');
  if (isLost.paragraphs) tell('Paragraphs are in no page of formatting');
  if (length && from !== length) tell('The text does not end with a paragraph mark');

  let sum = 0;
  const start = Object.fromEntries(STORIES.map((story) => { const begin = sum; sum += lengths[story]; return [story, begin]; })) as Record<Story, number>;
  const lookAt = (position: number): readonly Modification[] => (position < length ? runAt(looks, places[position]!)?.look ?? [] : []);
  return { length, paragraphs, start, char: (position) => characters[position] ?? -1, look: lookAt, isSpecial: (position) => isOn(lookAt(position), 'CFSpec') };
}

// ---- tables ----

// How many cells the mark of a row defines.
function cellsOf(look: readonly Modification[]): number {
  let count = 0;
  for (const { code, value } of look) {
    if (code === CODE.TDefTable) count = value[0]!;
    else if (code === CODE.TInsert) count = Math.max(count, value[0]!) + value[1]!;
    else if (code === CODE.TDelete) count -= Math.max(0, Math.min(count, value[1]!) - value[0]!);
  }
  return count;
}
const MERGED = 0x20, STARTS_MERGED = 0x40;

// The paragraphs of one text, which begins and ends outside of all tables.
export function checkTables(paragraphs: readonly Para[], where: string, tell: Tell): void {
  interface Level { cells: { readonly from: number; readonly end: number }[]; from?: number }
  const levels: Level[] = [];
  let wasCell = 0;
  const close = (depth: number): void => {
    for (const { cells, from } of levels.splice(depth)) if (cells.length || from !== undefined) tell('A table ends in the middle of a row', where);
  };
  for (const paragraph of paragraphs) {
    const { depth, mark, look, from, end } = paragraph;
    if (mark === 7 && depth !== 1) tell('The mark of a cell stands at another depth than 1', depth);
    close(depth);
    while (levels.length < depth) levels.push({ cells: [] });
    if (!depth) { wasCell = 0; continue; }
    // What begins at this depth is also content of the cells around it.
    for (const level of levels) level.from ??= from;
    const level = levels[depth - 1]!, isRowEnd = depth === 1 ? mark === 7 && isOn(look, 'PFTtp') : isOn(look, 'PFInnerTtp'), isCellEnd = !isRowEnd && (depth === 1 ? mark === 7 : isOn(look, 'PFInnerTableCell'));
    if (depth > 1 && (isRowEnd || isCellEnd) && mark !== 13) tell('A cell in a cell does not end with a paragraph mark', mark);
    if (mark !== 7 && isOn(look, 'PFTtp')) tell('Something else than the mark of a cell is said to end a row', mark);
    if (isRowEnd) {
      if (wasCell !== depth) tell('No cell stands before the end of a row', where);
      if (from !== end) tell('There is text before the end of a row', where);
      const { cells } = level, count = cellsOf(look), definition = valueOf(look, 'TDefTable');
      if (!cells.length || cells.length > 63) tell('A row has no cells or more than 63', cells.length);
      if (cells.length !== count) tell('A row has another number of cells than its mark defines', `${cells.length} for ${count}`);
      if (!isOn(look, 'PFInTable')) tell('The end of a row is not in a table');
      if (definition) {
        const defined = 1 + (definition[0]! + 1) * 2;
        cells.forEach((cell, i) => {
          const flags = defined + i * 20 + 2 <= definition.length ? u16(definition, defined + i * 20) : 0;
          if ((flags & MERGED) && !(flags & STARTS_MERGED) && cell.end > cell.from) tell('A cell that goes on from the row above has something in it', where);
        });
      }
      levels[depth - 1] = { cells: [] };
      // The row is content of the cell around it.
      wasCell = -depth;
    } else {
      if (look.some(({ code }) => kindOf(code) === KIND.table)) tell('A paragraph that ends no row has formatting of a table', NAME.get(look.find(({ code }) => kindOf(code) === KIND.table)!.code));
      if (isCellEnd) { level.cells.push({ from: level.from!, end }); delete level.from; wasCell = depth; } else wasCell = 0;
    }
  }
  close(0);
}
