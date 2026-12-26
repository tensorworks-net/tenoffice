// The text of a shape as records, the opposite of text.ts. What a paragraph or a run has from the master is left out, and
// indents and tabs, which paragraphs cannot have for themselves, are said for each level by the ruler.
import type { ListStyle, TextField } from '../../core/drawing/model.ts';
import { asListStyle, cascadeCharacter, cascadeParagraph } from '../../core/drawing/paint/paragraphs.ts';
import { entryOf } from '../../core/entries.ts';
import { bytes, concat, utf16, writeRecord } from '../../core/ole/records.ts';
import { languageId } from '../../core/text/languages.ts';
import type { CharacterProps, Hyperlink } from '../../core/text/properties.ts';
import { isParagraph, paragraph, type Embed, type Paragraph, type RichText } from '../../core/text/text.ts';
import { lookOf, plainOf } from './plain.ts';
import { T } from './names.ts';
import { LEVELS } from './styles.ts';
import {
  characterFields, needed, ownFields, paragraphFields, writeCharacterFields, writeNineFields, writeParagraphFields, type Fields, type LevelFields, type StyleLook,
} from './write-style.ts';

export interface TextLook extends StyleLook {
  readonly kind: number;                   // TEXT: title, body…
  readonly styles: readonly (ListStyle | undefined)[];         // what the text takes its formatting from, the weakest first
  readonly own?: ListStyle | undefined;    // the shape's, the last of `styles`
  base(level: number): LevelFields;        // what it has from the master by itself
  link(link: Hyperlink): Uint8Array | undefined;               // the record for what happens on a click
  readonly language?: string | undefined;  // what the document says of all text
  readonly pattern?: boolean;              // on a master: it shows what the levels look like, and has no formatting itself
}

export interface WrittenText {
  readonly records: readonly Uint8Array[];
  readonly nine?: Uint8Array;              // formatting that PowerPoint 2000 added, for the shape's data
  readonly ends: readonly number[];        // where in the characters the marks of the paragraphs are
}

// Neighbors that say the same become one.
class Spans {
  readonly #spans: { length: number; readonly key: string; readonly data: Uint8Array }[] = [];
  #parted = false;

  add(length: number, data: Uint8Array): void {
    const key = data.join(), last = this.#spans.at(-1);
    if (last?.key === key && !this.#parted) last.length += length;
    else if (length) this.#spans.push({ length, key, data });
    if (length) this.#parted = false;
  }
  part(): void { this.#parted = true; }    // what comes next is by itself
  write(): Uint8Array { return concat(this.#spans.flatMap(({ length, data }) => [bytes('u4', length), data])); }
}

const RULED: ReadonlySet<string> = new Set(['leftMargin', 'indent', 'defaultTabSize', 'tabStops']);
const TURNS = 16;                          // how many numbers there are for the pieces of an extension
const NOTHING = bytes('u4', 0);

export function writeText(text: RichText, look: TextLook): WrittenText {
  const { kind, styles, pattern } = look, paragraphs = new Spans(), runs = new Spans(), languages = new Spans(), levels = new Spans(), ends: number[] = [];
  const marks: Uint8Array[] = [], links: Uint8Array[] = [], indented = new Indented(), nines: { readonly key: string; readonly data: Uint8Array }[] = [];
  let characters = '';
  for (const [i, block] of (text.blocks.some(isParagraph) ? text.blocks : [paragraph()]).entries()) {
    if (!isParagraph(block)) continue;
    if (i > 0) characters += '\r';
    const own = block.props.level ?? 0, level = Math.min(own, LEVELS - 1), base = look.base(level), from = characters.length;
    const fields = paragraphFields(cascadeParagraph(styles, own, block.props), look), says = ownFields(block.props), changed = Object.entries(needed(fields.paragraph, base.paragraph, says));
    indented.add(level, Object.fromEntries(changed.filter(([name]) => RULED.has(name))), block);
    const nine = writeNineFields(needed(fields.nine, base.nine, says));
    if (nines.at(-1)?.key !== nine.join()) nines.push({ key: nine.join(), data: nine });
    const turn = (nines.length - 1) % TURNS;
    const add = (length: number, props: CharacterProps): void => {
      const all = cascadeCharacter([...styles, asListStyle(props)], own);
      runs.add(length, writeCharacterFields({ ...needed(characterFields(all, look), base.character, ownFields(props)), ...(turn && { run9: turn }) }));
      languages.add(length, writeLanguage(props.language || props.languageEastAsian || all.language !== look.language ? all : {}));
    };
    for (const { text: words, embed, props: own } of block.content) {
      const props = embed?.type === 'math' ? { ...lookOf(embed), ...own } : own;
      const at = characters.length, mark = embed && markOf(embed, at), shown = mark ? '*' : words ?? plainOf(embed, own);
      if (mark) marks.push(mark);
      characters += shown.replace(/[\r\n\f\x0e]/g, '\v');
      const link = props.link && shown && look.link(props.link);
      if (link) runs.part();
      add(shown.length, props);
      if (link) runs.part(); // LibreOffice lets the link go on as far as the run does
      if (link) links.push(link, writeRecord(T.TextInteractive, bytes('i4', at, characters.length)));
    }
    ends.push(characters.length);
    add(1, block.mark ?? {}); // the paragraph's mark, which the last one has too
    levels.add(characters.length + 1 - from, bytes('u2', level));
    paragraphs.add(characters.length + 1 - from, concat([bytes('u2', level), writeParagraphFields(Object.fromEntries(changed.filter(([name]) => !RULED.has(name))))]));
  }
  // Levels that no paragraph has now, but the shape says something of.
  for (const [level, says] of (look.own?.levels ?? []).slice(0, LEVELS).entries()) {
    const { paragraph: fields } = paragraphFields(cascadeParagraph(styles, level, {}), look);
    if (says.paragraph) indented.levels[level] ??= Object.fromEntries(Object.entries(needed(fields, look.base(level).paragraph, ownFields(says.paragraph))).filter(([name]) => RULED.has(name)));
  }
  const narrow = /^[\x00-\x7f\xa0-\xff]*$/.test(characters), indents = writeRuler(indented.levels, indented.tabbed);
  return {
    records: [
      writeRecord(T.TextHeader, bytes('u4', kind)),
      ...(characters ? [narrow ? writeRecord(T.TextBytes, Uint8Array.from(characters, (character) => character.charCodeAt(0))) : writeRecord(T.TextChars, utf16(characters))] : []),
      pattern ? writeRecord(T.MasterTextProp, levels.write()) : writeRecord(T.StyleTextProp, [paragraphs.write(), runs.write()]), ...marks, writeRecord(T.TextSpecialInfo, languages.write()), ...links, ...(indents ? [indents] : []),
    ],
    ...(nines.some(({ data }) => data.length > NOTHING.length) && { nine: writeRecord(T.StyleTextProp9, nines.flatMap(({ data }) => [data, NOTHING, NOTHING])) }),
    ends,
  };
}

// ---- fields and languages ----

const DATES = 13;

// The record for a field that old versions know. Its place in the text is held by one character.
function markOf(embed: Embed, at: number): Uint8Array | undefined {
  if (embed.type !== 'field') return undefined;
  const { field } = embed as TextField;
  if (field === 'slidenum') return writeRecord(T.SlideNumberMark, bytes('u4', at));
  const format = field === 'datetimeFigureOut' || field === 'datetime' ? 1 : Number(/^datetime(\d+)$/.exec(field)?.[1]);
  return format >= 1 && format <= DATES ? writeRecord(T.DateTimeMark, bytes('u4 u1 u1 u2', at, format - 1, 0, 0)) : undefined;
}

const PROOFING = 1, LANGUAGE = 2, OTHER_LANGUAGE = 4;

function writeLanguage({ language, languageEastAsian }: CharacterProps): Uint8Array {
  const [first, second] = [language, languageEastAsian].map((tag) => (tag ? languageId(tag) : undefined));
  return first === undefined ? NOTHING : bytes('u4 u2', PROOFING | LANGUAGE | OTHER_LANGUAGE, 0, first, second ?? 0);
}

// ---- the ruler ----

// All paragraphs of a level share their indents, and all of the shape their tabs. Where they differ, which only the DrawingML can
// say, each level gets the indents that most of them have, and the tabs are those of the first one with a tab in it.
class Indented {
  readonly levels: (Fields | undefined)[] = [];
  tabbed: Fields | undefined;
  readonly #counts: Map<string, number>[] = [];
  readonly #most: number[] = [];

  add(level: number, ruled: Fields, { content }: Paragraph): void {
    if (!this.tabbed && content.some(({ text }) => text?.includes('\t'))) this.tabbed = ruled;
    const { tabStops: _, ...indents } = ruled, key = JSON.stringify(indents), counts = (this.#counts[level] ??= new Map());
    const count = (counts.get(key) ?? 0) + (content.length ? 1 : 0);
    counts.set(key, count);
    if (this.levels[level] && count <= (this.#most[level] ?? 0)) return;
    this.levels[level] = ruled;
    this.#most[level] = count;
  }
}

const TAB_SIZE = 1, TABS = 4, MARGIN = 8, INDENT = 0x100;

export function writeRuler(levels: readonly (Fields | undefined)[], tabbed?: Fields): Uint8Array | undefined {
  const first = (name: string) => entryOf(levels.find((level) => entryOf(level, name) !== undefined), name), size = first('defaultTabSize'), tabs = tabbed ? tabbed['tabStops'] : first('tabStops'), parts: Uint8Array[] = [];
  let mask = 0;
  const add = (bit: number, value: number | readonly number[] | undefined): void => {
    if (value === undefined) return;
    mask |= bit;
    parts.push(typeof value === 'number' ? bytes('i2', value) : bytes('i2', ...value));
  };
  add(TAB_SIZE, size);
  add(TABS, tabs);
  for (const [i, level] of levels.entries()) {
    add(MARGIN << i, level?.['leftMargin']);
    add(INDENT << i, level?.['indent']);
  }
  return mask ? writeRecord(T.TextRuler, [bytes('u4', mask), ...parts]) : undefined;
}
