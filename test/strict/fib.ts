// The start of a Word file ([MS-DOC] 2.5): how long everything is that the versions of Word have added to it, and where the parts are.
import { i32, u16, u32 } from './values.ts';

export type Tell = (rule: string, detail?: string | number) => void;
export interface DocStreams {
  readonly main: Uint8Array;
  readonly table: Uint8Array;
  readonly data: Uint8Array;
  readonly objects?: ReadonlySet<string>;  // the names of the storages in ObjectPool
}

export const STORIES = ['main', 'footnotes', 'headers', 'macros', 'comments', 'endnotes', 'textBoxes', 'headerTextBoxes'] as const;
export type Story = (typeof STORIES)[number];

export const PART = {
  styles: 1, footnoteMarks: 2, footnotes: 3, commentMarks: 4, comments: 5, sections: 6, glossaryNames: 9, glossary: 10, headers: 11, characters: 12, paragraphs: 13, fonts: 15, fields: 16, headerFields: 17,
  footnoteFields: 18, commentFields: 19, bookmarkNames: 21, bookmarkStarts: 22, bookmarkEnds: 23, settings: 31, associated: 32, pieces: 33, commentAuthors: 36, commentRangeNames: 37, shapes: 40, headerShapes: 41,
  commentRangeStarts: 42, commentRangeEnds: 43, endnoteMarks: 46, endnotes: 47, endnoteFields: 48, drawings: 50, authors: 51, fontFiles: 61, textBoxes: 56, textBoxFields: 57, headerTextBoxes: 58, headerTextBoxFields: 59,
  lists: 73, listOverrides: 74, textBoxBreaks: 75, headerTextBoxBreaks: 76, glossaryStyles: 83, listNames: 91, permissionNames: 141,
} as const;
export type Part = keyof typeof PART;
const NEEDED: readonly Part[] = ['styles', 'characters', 'paragraphs', 'fonts', 'sections', 'settings', 'associated', 'pieces'];
const EMPTY = [7, 14, 20, 25, 26, 34, 35, 38, 39, 45, 49, 69], ELSEWHERE = [0, 77, 78, 79, 87]; // these are not in the table stream, or nothing
// A part is there if, and only if, a text has characters.
const WITH_TEXT: readonly (readonly [Story, ...Part[]])[] = [
  ['footnotes', 'footnotes', 'footnoteMarks'], ['headers', 'headers'], ['comments', 'comments', 'commentMarks', 'commentAuthors'], ['endnotes', 'endnotes', 'endnoteMarks'],
  ['textBoxes', 'textBoxes', 'textBoxBreaks'], ['headerTextBoxes', 'headerTextBoxes', 'headerTextBoxBreaks'],
];

// By version: how many parts it lists, how much follows, and the lengths that its settings may have.
const VERSIONS: Readonly<Record<number, { readonly parts: number; readonly more: number; readonly settings: readonly number[] }>> = {
  0xc1: { parts: 0x5d, more: 0, settings: [500] }, 0xd9: { parts: 0x6c, more: 2, settings: [544] }, 0x101: { parts: 0x88, more: 2, settings: [594] },
  0x10c: { parts: 0xa4, more: 2, settings: [616] }, 0x112: { parts: 0xb7, more: 5, settings: [674, 690, 694] },
};

export interface Fib {
  readonly version: number;
  readonly used: number;                   // up to where the stream with the text means something
  readonly lengths: Readonly<Record<Story, number>>;
  readonly isGlossary: boolean;
  part(name: Part): Uint8Array;            // empty if it is not there
  at(name: Part): number;
}

export function checkFib({ main, table }: DocStreams, tell: Tell): Fib | undefined {
  if (main.length < 32 || u16(main) !== 0xa5ec) { tell('The file does not begin as a Word file'); return undefined; }
  const flags = u16(main, 10), isEncrypted = (flags & 0x100) !== 0, isGlossary = (flags & 2) !== 0;
  if (![0xbf, 0xc1].includes(u16(main, 12))) tell('nFibBack is not one of the two allowed', u16(main, 12));
  if (!(flags & 0x1000)) tell('fExtChar is not set');
  if (!isEncrypted && u32(main, 14)) tell('lKey is set though nothing is encrypted');
  if (u16(main, 8) && (isGlossary || !(flags & 1))) tell('pnNext is set in a file that is no template');
  if (u16(main, 32) !== 14) { tell('csw is not 14', u16(main, 32)); return undefined; }
  if (u16(main, 62) !== 22) { tell('cslw is not 22', u16(main, 62)); return undefined; }
  const longs = Array.from({ length: 22 }, (_, i) => i32(main, 64 + i * 4)), [used, , , ...counts] = longs as [number, ...number[]];
  if (used > main.length || used < 0) tell('cbMac is beyond the end of the stream', `${used} of ${main.length}`);
  for (const at of [6, 20, 21]) if (longs[at]) tell(`Long ${at} of the FIB must be 0`, longs[at]);
  const lengths = Object.fromEntries(STORIES.map((story, i) => [story, counts[i]!])) as Record<Story, number>;
  for (const story of STORIES) if (lengths[story] < 0) tell('A text has less than no characters', story);

  const parts = u16(main, 152), after = 154 + parts * 8, more = u16(main, after), version = more ? u16(main, after + 2) : u16(main, 2), known = VERSIONS[version <= 0xc1 ? 0xc1 : version];
  // Word for the Mac has versions of its own.
  if (!known) tell('nFib is not one of the known versions', version);
  else if (!main[18]) {
    if (parts !== known.parts) tell('The number of parts is not that of the version', `${parts} for 0x${version.toString(16)}`);
    if (more !== known.more) tell('cswNew is not that of the version', `${more} for 0x${version.toString(16)}`);
    const settings = u32(main, 154 + PART.settings * 8 + 4);
    if (!known.settings.includes(settings)) tell('The settings do not have the length of the version', `${settings} for 0x${version.toString(16)}`);
  }
  if (version >= 0xd9 && ((flags >> 4) & 15) !== 15) tell('cQuickSaves is not 15 in a file of Word 2000 or later');
  const place = (index: number): readonly [number, number] => (index < parts ? [u32(main, 154 + index * 8), u32(main, 158 + index * 8)] : [0, 0]);
  for (let index = 0; index < parts; index++) {
    const [at, length] = place(index);
    if (EMPTY.includes(index) && length) tell('A part must be empty that is not', index);
    if (!ELSEWHERE.includes(index) && length && at + length > table.length) tell('A part goes beyond the end of the table stream', index);
  }
  for (const name of NEEDED) if (!place(PART[name])[1]) tell('A part is missing that every file has', name);
  // [MS-DOC] does not say so, but Word 2021 refuses such a file.
  for (const name of ['characters', 'paragraphs'] as const) if (!place(PART[name])[0]) tell('The list of the pages of formatting is at the start of the table stream', name);
  for (const [story, ...names] of WITH_TEXT) for (const name of names) {
    if ((lengths[story] > 0) !== (place(PART[name])[1] > 0)) tell('A part is there without its text, or the text without it', name);
  }
  if (!isGlossary) for (const name of ['glossaryNames', 'glossary', 'glossaryStyles'] as const) if (place(PART[name])[1]) tell('Only a file of building blocks may have this part', name);
  return {
    version, used, lengths, isGlossary, at: (name) => place(PART[name])[0],
    part: (name) => { const [at, length] = place(PART[name]); return length ? table.subarray(at, at + length) : new Uint8Array(); },
  };
}

// Positions, and as many entries of one size as there are stretches between them ([MS-DOC] 2.2.2).
export interface Stretches { readonly positions: readonly number[]; readonly entries: readonly Uint8Array[] }
export function stretches(data: Uint8Array, size: number, name: string, tell: Tell, mayRepeat = false): Stretches {
  const count = (data.length - 4) / (size + 4);
  if (!data.length) return { positions: [], entries: [] };
  if (!Number.isInteger(count) || count < 0) { tell('A list of positions does not have a whole number of entries', name); return { positions: [], entries: [] }; }
  const positions = Array.from({ length: count + 1 }, (_, i) => u32(data, i * 4));
  // The last one may be anything in many of them, but not less than those before.
  if (positions.some((position, i) => i > 0 && (mayRepeat ? position < positions[i - 1]! : position <= positions[i - 1]!))) tell(mayRepeat ? 'Positions are not in order' : 'Positions are not in order or are there twice', name);
  return { positions, entries: Array.from({ length: count }, (_, i) => data.subarray((count + 1) * 4 + i * size, (count + 1) * 4 + (i + 1) * size)) };
}

// A table of strings ([MS-DOC] 2.2.4).
export interface Texts { readonly texts: readonly string[]; readonly extras: readonly Uint8Array[] }
export function strings(data: Uint8Array, name: string, extra: number, tell: Tell): Texts {
  if (!data.length) return { texts: [], extras: [] };
  if (u16(data) !== 0xffff) { tell('A table of strings does not say that its characters are wide', name); return { texts: [], extras: [] }; }
  if (u16(data, 4) !== extra) tell('A table of strings has another size of extra data', name);
  const texts: string[] = [], extras: Uint8Array[] = [], own = u16(data, 4);
  let at = 6;
  for (let i = u16(data, 2); i > 0; i--) {
    const length = u16(data, at), end = at + 2 + length * 2 + own;
    if (end > data.length) { tell('A table of strings is cut off', name); return { texts, extras }; }
    texts.push(String.fromCharCode(...Array.from({ length }, (_, k) => u16(data, at + 2 + k * 2))));
    extras.push(data.subarray(end - own, end));
    at = end;
  }
  if (at !== data.length) tell('A table of strings is longer than its strings', name);
  return { texts, extras };
}
