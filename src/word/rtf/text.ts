// The text itself: what the control words in it do that is not formatting, and where a word is looked up.
import { entryOf } from '../../core/entries.ts';
import type { Embed, RichText } from '../../core/text/text.ts';
import type { ClearingBreak, PositionedTab, Separator } from '../model.ts';
import { CHARACTER_WORDS } from './character.ts';
import type { ReadWord } from './codec.ts';
import type { Destination } from './destination.ts';
import { placeNumber } from './page-number.ts';
import { PARAGRAPH_WORDS } from './paragraph.ts';
import type { Lookup, Reader } from './reader.ts';
import { SECTION_WORDS, sectionOf, type RawSection } from './section.ts';
import { DOCUMENT_WORDS } from './settings.ts';
import { Story } from './story.ts';
import { CELL_WORDS, NEW_ROW, ROW_WORDS } from './table-props.ts';
import { LINE_WORDS } from './values.ts';

// ---- formatting ----

// Each word of formatting, and what of the reader's it changes. A word that is in two tables means what the first says.
type Change = (reader: Reader, value: number | undefined) => void;
const PROPERTIES = new Map<string, Change>();
function add<P>(words: ReadonlyMap<string, ReadWord<P>>, target: (reader: Reader) => P): void {
  for (const [name, read] of words) if (!PROPERTIES.has(name)) PROPERTIES.set(name, (reader, value) => read(target(reader), value, reader));
}
add(CHARACTER_WORDS, (reader) => reader.editCharacter());
add(PARAGRAPH_WORDS, (reader) => reader.editParagraph());
for (const [name, read] of LINE_WORDS) PROPERTIES.set(name, (reader, value) => changeLine(reader, (line) => read(line, value, (index) => reader.color(index))));
add(CELL_WORDS, (reader) => reader.cell);
add(ROW_WORDS, (reader) => reader.row);
add(SECTION_WORDS, (reader) => reader.editSection() as RawSection); // what is missing is the document's
add(DOCUMENT_WORDS, (reader) => reader.document);

// Only files that know of them say that they are on.
for (const name of ['aspalpha', 'aspnum', 'adjustright']) {
  const change = PROPERTIES.get(name)!;
  PROPERTIES.set(name, (reader, value) => {
    reader.usesSpacing = true;
    change(reader, value);
  });
}

export const property: Lookup = (reader, name, value) => {
  const change = PROPERTIES.get(name);
  change?.(reader, value);
  return change !== undefined;
};

type Line = Parameters<NonNullable<ReturnType<typeof LINE_WORDS.get>>>[0];
function changeLine(reader: Reader, change: (line: Line) => void): void {
  const { side } = reader;
  if (!side) return;
  const target = side.on === 'character' ? reader.editCharacter() : side.on === 'paragraph' ? reader.editParagraph() : side.on === 'row' ? reader.row : side.on === 'cell' ? reader.cell : reader.editSection();
  const line = { style: 'none', width: 0, ...side.get(target) };
  change(line);
  side.set(target, line);
}

// ---- characters ----

const CHARACTERS: Readonly<Record<string, string>> = {
  tab: '\t', page: '\f', column: '\x0e', emdash: '—', endash: '–', emspace: '\u2003', enspace: '\u2002', qmspace: '\u2005', bullet: '•',
  lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', zwbo: '\u200b', zwnbo: '\u2060', zwj: '\u200d', zwnj: '\u200c', ltrmark: '\u200e', rtlmark: '\u200f',
};

const embed = <E extends Embed>(made: E): E => made;
const TAB_SIDES = { l: 'left', c: 'center', r: 'right' } as const, TAB_LEADERS: Readonly<Record<string, string>> = { dot: 'dot', mdot: 'middleDot', minus: 'hyphen', uscore: 'underscore' };
const BREAK_SIDES = [undefined, 'left', 'right', 'all'] as const;

type Action = (reader: Reader, value: number | undefined) => void;

// Numbers that are filled in where they are shown, which are fields elsewhere.
const field = (instruction: string): Action => (reader) => {
  const { story } = reader.group, props = reader.look;
  story.marker(embed({ type: 'fieldStart', instruction } as Embed), props);
  story.marker({ type: 'fieldEnd' }, props);
};
// Everything about the paragraph that ends here. It has the number of a list of old if it says so.
function paragraphHere(reader: Reader): ReturnType<Reader['useParagraph']> {
  const paragraph = reader.useParagraph(), { story, numbering } = { story: reader.group.story, numbering: paragraph.numbering };
  const isListed = reader.hasList(paragraph.listNumber);
  if (!isListed && numbering === undefined && reader.number) story.prepend(reader.number);
  const saved = (reader.number ?? []).map(({ text = '' }) => text).join('').split('\t')[0]!.trim();
  reader.number = undefined;
  const list = isListed ? undefined : reader.oldLists.next(numbering, saved);
  return list ? { ...paragraph, list } : paragraph;
}

const say = (character: string): Action => (reader) => reader.group.story.text(character, reader.look);
const endParagraph: Action = (reader) => reader.group.story.endParagraph(paragraphHere(reader), reader.useCharacter());
const depthOf = (reader: Reader): number => Math.max(2, reader.group.paragraph.depth ?? 2);

function endSection(reader: Reader): void {
  if (!reader.isBody) return endParagraph(reader, undefined);
  const { story } = reader.group, props = paragraphHere(reader);
  story.endParagraph({ ...props, section: takeSection(reader) }, reader.useCharacter(), 0);
}
export function takeSection(reader: Reader, props = reader.group.section): ReturnType<typeof sectionOf> {
  const raw = { ...reader.document.page, ...props };
  placeNumber(reader, raw);
  const section = sectionOf(raw, reader.headers, reader.footers, reader);
  [reader.headers, reader.footers] = [{}, {}];
  return section;
}

const newRow: Action = (reader) => {
  [reader.row, reader.cell] = [{ ...NEW_ROW, cells: [] }, {}];
  if (!reader.nested) reader.group.story.rowOpen = true;
};

export const ACTIONS: Readonly<Record<string, Action>> = {
  ...Object.fromEntries(Object.entries(CHARACTERS).map(([word, character]): [string, Action] => [word, say(character)])),
  par: endParagraph,
  sect: endSection,
  plain: (reader) => reader.setCharacter({}),
  pard: (reader) => reader.setParagraph({}),
  sectd: (reader) => {
    // Lines around the page that are given before the first section are the document's.
    const { group: { section: { borders } }, document } = reader;
    if (borders && !reader.sectionBegun && reader.isBody) document.page = { ...document.page, borders };
    reader.sectionBegun = true;
    reader.newSection();
    reader.oldLists.outline.clear();
  },
  // Tables.
  trowd: newRow,
  cellx: (reader, value) => {
    reader.row.cells = [...reader.row.cells, { ...reader.cell, right: value ?? 0 }];
    reader.cell = {};
  },
  cell: (reader) => reader.group.story.endCell(paragraphHere(reader), reader.useCharacter(), 1),
  nestcell: (reader) => reader.group.story.endCell(paragraphHere(reader), reader.useCharacter(), depthOf(reader)),
  row: (reader) => reader.group.story.endRow(reader.row, reader.useCharacter(), 1),
  nestrow: (reader) => reader.group.story.endRow(reader.row, reader.useCharacter(), depthOf(reader)),
  // Breaks and tabs with more to them.
  softpage: () => {}, softcol: () => {}, softline: () => {}, softlheight: () => {},
  // {\lbr3\line}: what kind the line break after it is.
  lbr: (reader, value = 0) => { reader.breakSide = BREAK_SIDES[value]; },
  line: (reader) => {
    const { breakSide: side } = reader;
    reader.breakSide = undefined;
    if (side) reader.group.story.embed(embed<ClearingBreak>({ type: 'clearingBreak', side }), reader.look);
    else say('\v')(reader, undefined);
  },
  // Numbers and marks.
  chpgn: field('PAGE'), chdate: field('DATE'), chdpl: field('DATE \\@ "dddd, MMMM d, yyyy"'), chdpa: field('DATE \\@ "ddd, MMM d, yyyy"'), chtime: field('TIME'), sectnum: field('SECTION'),
  chftn: (reader) => {
    if (reader.inNote) reader.group.story.embed({ type: 'noteMark' }, reader.look);
    else reader.group.story.numbered = true;
  },
  chatn: () => {},
  chftnsep: (reader) => reader.group.story.embed(embed<Separator>({ type: 'separator' }), reader.look),
  chftnsepc: (reader) => reader.group.story.embed(embed<Separator>({ type: 'separator', continued: true }), reader.look),
  // Tracked changes: what follows a paragraph's or a section's is how it was. See `was` in destinations.
};

// {\ptabldot\pindtabqr}: a tab to a place on the page.
const POSITIONED = /^p(indent|margin)tabq([lcr])$/;
function positionedTab(reader: Reader, name: string): boolean {
  const [, from, side] = POSITIONED.exec(name.replace(/^pindtab/, 'pindenttab').replace(/^pmartab/, 'pmargintab')) ?? [];
  if (!from) return false;
  const { leader } = reader;
  reader.leader = undefined;
  reader.group.story.embed(embed<PositionedTab>({ type: 'positionedTab', align: TAB_SIDES[side as 'l'], relativeTo: from as 'indent', ...(leader && { leader }) }), reader.look);
  return true;
}

// ---- text ----

export const body = (reader: Reader): Destination => ({
  symbols: true,
  text: (text) => {
    // The control characters that a file has as they are mean nothing. For breaks there are words.
    const { story } = reader.group, shown = text.replace(/[\0-\x08\x0a-\x1f]/g, '');
    if (shown) story.text(shown, reader.look);
  },
  word(name, value) {
    const action = entryOf(ACTIONS, name);
    if (action) {
      action(reader, value);
      return true;
    }
    if (property(reader, name, value)) return true;
    const leader = /^ptabl(\w+)$/.exec(name)?.[1];
    if (leader) {
      reader.leader = entryOf(TAB_LEADERS, leader);
      return true;
    }
    return positionedTab(reader, name);
  },
});

// A text of its own: of a note, a header, a shape. It begins as if nothing had been said, and what is said in it is
// forgotten after it.
const MOST_TEXTS = 50;                     // notes in notes in fields, beyond which a file is not meant to be read
export function newStory(reader: Reader, done: (content: RichText) => void, options: { readonly note?: boolean; readonly piece?: boolean } = {}): Destination {
  const { row, cell, inNote, number, nested, shape, takePicture, object, fieldIn, headers, footers, isBody } = reader, story = new Story(reader, reader.group.story.depth + 1);
  if (story.depth > MOST_TEXTS) { reader.scanner.skipGroup(); return {}; }
  reader.group.story = story;
  reader.group.link = undefined;
  reader.group.shapeField = undefined;
  // But for a piece, which is within a line.
  if (!options.piece) {
    reader.setCharacter({});
    reader.setParagraph({});
  }
  [reader.row, reader.cell, reader.inNote, reader.number, reader.nested] = [{ ...NEW_ROW, cells: [] }, {}, options.note ?? inNote, undefined, false];
  // It may talk of sections, but it has none.
  reader.newSection();
  Object.assign(reader, { shape: undefined, takePicture: undefined, object: undefined, headers: {}, footers: {}, isBody: false });
  return {
    ...body(reader),
    close(group) {
      Object.assign(reader, { row, cell, inNote, number, nested, shape, takePicture, object, fieldIn, headers, footers, isBody });
      done(options.piece ? story.piece() : story.finish(group.paragraph, group.character));
    },
  };
}
