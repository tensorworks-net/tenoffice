// The file information block at the start of the WordDocument stream ([MS-DOC] 2.5): which version wrote the file, how long
// its texts are, and where everything else is. Word 6 and 95 have the same one, only shorter and without its counts.
import { Reader } from '../../core/image/reader.ts';
import { DocumentError } from '../../core/error.ts';

// The parts of the table stream, by their place in the list of where they are.
export const PARTS = {
  styles: 1, footnoteMarks: 2, footnotes: 3, commentMarks: 4, comments: 5, sections: 6, headers: 11, characters: 12, paragraphs: 13, fonts: 15,
  fields: 16, headerFields: 17, footnoteFields: 18, commentFields: 19, bookmarkNames: 21, bookmarkStarts: 22, bookmarkEnds: 23, commands: 24, settings: 31, associated: 32, pieces: 33, commentAuthors: 36,
  commentBookmarks: 37, drawnObjects: 38, headerDrawnObjects: 39, shapes: 40, headerShapes: 41, commentStarts: 42, commentEnds: 43, endnoteMarks: 46, endnotes: 47, endnoteFields: 48, drawings: 50, authors: 51,
  textBoxes: 56, textBoxFields: 57, headerTextBoxes: 58, headerTextBoxFields: 59, variables: 60, fontFiles: 61, lists: 73, listOverrides: 74, textBoxBreaks: 75, headerTextBoxBreaks: 76, listNames: 91,
  htmlBlocks: 109, commentExtras: 112, tagNames: 114, tagStarts: 115, tagEnds: 117, tagData: 118, controlNames: 137, controlStarts: 138, controlEnds: 139,
  permissionNames: 141, permissionStarts: 142, permissionEnds: 143, permissionUsers: 144, theme: 181, colorMap: 182,
} as const;
export type Part = keyof typeof PARTS;

// The texts, one after the other in one sequence of characters.
export const STORIES = ['main', 'footnotes', 'headers', 'macros', 'comments', 'endnotes', 'textBoxes', 'headerTextBoxes'] as const;
export type Story = (typeof STORIES)[number];

export interface Fib {
  readonly version: number;                // nFib. Word 97 and later: 0xc1 and up
  readonly isWord97: boolean;
  readonly isWord2: boolean;               // Word 1 and 2 for Windows share the old tables and text encoding
  readonly language: number;
  readonly isComplex: boolean;             // Word 6: saved quickly, so that the text is in pieces
  readonly table: '0Table' | '1Table';
  readonly isWide: boolean;                // Word 95 in East Asia: characters of two bytes
  readonly textStart: number;              // Word 6: where the text is if it is in one piece
  readonly textEnd: number;
  readonly lengths: Readonly<Record<Story, number>>;
  readonly parts: ReadonlyMap<Part, readonly [offset: number, length: number]>;
  readonly pages?: { readonly characters: number; readonly paragraphs: number; readonly characterCount: number; readonly paragraphCount: number }; // Word 6: the first pages of formatting, should the list of them be short
}

export const VERSION_2000 = 0xd9, VERSION_2002 = 0x101, NOBODY = 'Unknown'; // the first of all authors of changes
const WORD_1 = 0xa59b, WORD_2 = 0xa5db, WORD_6 = [0xa5dc, 0xa697, 0xa698, 0xa699], WORD_97 = 0xa5ec, LAST_OF_WORD_2 = 37, LONGS_AT = 0x40, LEAST_PARTS = 0x5d;

export function readFib(stream: Uint8Array): Fib {
  if (stream.length < 0x200) throw new DocumentError('damaged', 'The document is cut off');
  const file = new Reader(stream);
  const id = file.u16(), nFib = file.u16(), isWord2 = id === WORD_1 || id === WORD_2;
  if (id !== WORD_97 && !WORD_6.includes(id) && !isWord2) throw new DocumentError('unsupported', 'This is not a Word document');
  const isWord97 = nFib >= 0x6a && id === WORD_97;
  const language = file.seek(6).u16(), flags = file.seek(10).u16();
  const textStart = file.seek(24).u32(), textEnd = file.u32();
  const common = {
    isWord97, isWord2, language, isComplex: (flags & 4) !== 0,
    table: flags & 0x200 ? '1Table' : '0Table', isWide: (flags & 0x1000) !== 0, textStart, textEnd,
  } as const;
  const parts = new Map<Part, readonly [number, number]>();
  const take = (offsetOf: (index: number) => number, end: number): void => {
    for (const [name, index] of Object.entries(PARTS) as [Part, number][]) {
      const at = offsetOf(index);
      if (at + 8 > Math.min(end, stream.length)) continue;
      const offset = file.seek(at).u32(), length = file.u32();
      if (length && length < 0x80000000) parts.set(name, [offset, length]);
    }
  };
  if (isWord97) {
    // How many numbers there are before the parts is said as well, but is the same in all versions.
    const counts = file.seek(LONGS_AT).list(22, 4, (reader) => reader.i32()), pairs = Math.max(LEAST_PARTS, file.u16()), from = file.at;
    file.seek(Math.min(stream.length, from + pairs * 8));
    const version = file.left >= 4 && file.u16() ? file.u16() : nFib;
    take((index) => from + index * 8, from + pairs * 8);
    return { ...common, version, lengths: lengthsOf(counts.slice(3)), parts };
  }
  const counts = file.seek(0x34).list(8, 4, (reader) => reader.i32());
  if (isWord2) {
    // Six bytes for each part. Word 1 has two fewer printer entries before the document settings.
    for (const [name, index] of Object.entries(PARTS) as [Part, number][]) {
      if (index > LAST_OF_WORD_2) continue;
      const slot = id === WORD_1 && index >= PARTS.settings ? index - 2 : index;
      const offset = file.seek(0x58 + slot * 6).u32(), length = file.u16();
      if (length) parts.set(name, [offset, length]);
    }
    return { ...common, version: nFib, lengths: lengthsOf(counts), parts };
  }
  // After the first 38 come ten bytes about the pages of formatting.
  take((index) => (index < 38 ? 0x58 + index * 8 : 0x192 + (index - 38) * 8), 0x2aa);
  const pages = file.seek(0x18a).list(4, 2, (reader) => reader.u16());
  return {
    ...common, version: nFib, lengths: lengthsOf(counts), parts,
    pages: { characters: pages[0]!, paragraphs: pages[1]!, characterCount: pages[2]!, paragraphCount: pages[3]! },
  };
}

const lengthsOf = (counts: readonly number[]): Fib['lengths'] =>
  Object.fromEntries(STORIES.map((story, i) => [story, Math.max(0, counts[i] ?? 0)])) as Record<Story, number>;

// Macros are a storage of this name. In .docm the same is a compound file of its own, a part of this type.
export const MACROS = 'Macros', VBA = 'application/vnd.ms-office.vbaProject';

// Strings about the document that every file has. Newer ones say most of it in their properties as well.
export const ASSOCIATED: Readonly<Record<number, 'template' | 'title' | 'subject' | 'keywords' | 'author' | 'lastAuthor'>> = {
  1: 'template', 2: 'title', 3: 'subject', 4: 'keywords', 6: 'author', 7: 'lastAuthor',
};
export const ASSOCIATED_STRINGS = 18;
