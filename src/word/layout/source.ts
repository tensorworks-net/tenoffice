// The document as layout reads it: every block with its styles applied, its number, its hidden parts taken out. Made
// anew for each version of a document, from formats that are remembered by the block they are of. A block may look
// different without having been edited, for the numbers in it are counted from the start of the document; its `stamp`
// is what they come to, and tells whether what is remembered is still good.
import type { Rgba } from '../../core/color.ts';
import type { Painters } from '../../core/drawing/paint/load.ts';
import type { Shape } from '../../core/drawing/model.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { solid } from '../../core/paint/scene.ts';
import type { LayoutInline, LayoutLabel, LayoutParagraph, TextStyle } from '../../core/text/layout.ts';
import type { CharacterProps, ParagraphProps, Spacing } from '../../core/text/properties.ts';
import { blockLength, isParagraph, type Block, type Paragraph, type RichText } from '../../core/text/text.ts';
import { frameOf, type Note, type RowProps, type SectionProps, type Table, type WordDocument } from '../model.ts';
import {
  formatNumber, labelsOf, plainLinksOf, resolveNumber, resolveParagraph, resolveRun, resolveTable, shadingColor, styleSheet,
  type Label, type Place, type PlainLinks, type ResolvedParagraph, type StyleSheet, type TextLabels,
} from '../resolve/index.ts';
import type { BlockFormat, CellFormat, PageFacts, PageNumber, ParagraphBorders, ParagraphFormat, Story, TableFormat } from './format.ts';
import { buildInlines, contentsOf, isChanged, isShown, markedStyle, type Dependence, type InlineContext, type Markup } from './inlines.ts';
import { linkedBoxes, type LinkedBox, type LinkedBoxes } from './linked.ts';
import type { NoteReference } from './notes.ts';
import { sectionsOf, type Sections } from './sections.ts';
import { onlySection, roomOf, type Pageless } from './stretch.ts';
import { verticalOf } from './turn.ts';
import { within, type Within } from './within.ts';

export interface SourceOptions extends Painters {
  readonly fonts: Fonts;
  readonly markup: Markup;
  readonly fieldCodes: boolean;
  readonly hyphenate?: LayoutParagraph['hyphenate'];
  readonly pageless?: Pageless;
}

export class Source {
  readonly document: WordDocument;
  readonly options: SourceOptions;
  readonly sections: Sections;
  readonly body: Story;
  readonly formatter: Formatter;
  readonly #notes: NoteNumbers;
  readonly #labels: TextLabels;
  readonly #styled = new Map<string, readonly number[]>();
  #lineNumberStyle: TextStyle | undefined;
  #linked: LinkedBoxes | undefined;

  constructor(document: WordDocument, options: SourceOptions, previous?: Source) {
    this.document = document;
    this.options = options;
    const sheet = styleSheet(document);
    this.formatter = previous?.formatter.sheet === sheet && previous.options === options ? previous.formatter
      : new Formatter(sheet, options);
    const { pageless } = options;
    this.sections = pageless ? { list: [onlySection(pageless)], starts: [0, document.body.blocks.length] } : sectionsOf(document);
    // Typing changes no numbers, so they are not counted again after every key.
    const alike = previous && this.formatter === previous.formatter && previous.document.settings === document.settings
      && previous.document.section === document.section
      && countsAlike(previous.document.body.blocks, document.body.blocks);
    this.#notes = alike ? previous.#notes : new NoteNumbers(document, this.sections, pageless !== undefined);
    this.#labels = alike ? previous.#labels : labelsOf(document, document.body);
    this.body = new TextStory(this.formatter, document.body, { labels: this.#labels, given: this.#givenAt() });
  }

  #givenAt(): Around['given'] {
    const { list, starts } = this.sections, usual = resolveParagraph(this.document, NONE).text.props.size ?? 10,
      all = list.map(({ props }) => givenOf(gridOf(props, usual), verticalOf(props.direction) !== undefined));
    if (all.every((given) => given === NOTHING_GIVEN)) return givesNothing;
    let section = 0;
    return (index) => {
      while (index >= starts[section + 1]! && section < list.length - 1) section++;
      while (index < starts[section]!) section--;
      return all[section]!;
    };
  }

  // A text of its own: a header, or what a text box holds.
  story(text: RichText, ownNumber?: string): Story {
    return this.formatter.story(text, { labels: labelsOf(this.document, text), given: givesNothing,
      ...(ownNumber !== undefined && { ownNumber }) });
  }
  note(note: Note, number = this.numberOf(note)): Story { return this.story(note.content, number); }

  // The boxes that share the text of one, or none if it has its own.
  linked({ textFlow }: Shape): readonly LinkedBox[] {
    return (textFlow && (this.#linked ??= linkedBoxes(this.document)).get(textFlow)) ?? [];
  }
  // Those that show another text than in an earlier version. Nothing to look for if nobody has asked for any.
  linkedAnew(previous: Source): readonly LinkedBox[] {
    if (!previous.#linked?.size) return [];
    this.#linked = linkedBoxes(this.document);
    const before = [...new Set(previous.#linked.values())];
    return [...new Set(this.#linked.values())].filter((boxes) => !before.some((old) => old.length === boxes.length
      && old.every(({ shape }, i) => shape === boxes[i]!.shape))).flat();
  }

  // Whether all numbers in the text are those of an earlier version.
  countsAs(previous: Source): boolean { return this.#labels === previous.#labels && this.#notes === previous.#notes; }

  // What a block shows that is decided elsewhere: the numbers in it.
  stamp(index: number): string {
    const block = this.document.body.blocks[index]!, notes = notesIn(block);
    return stampOf(block, index, this.#labels) + linksStamp(plainLinksOf(this.document, this.document.body), index)
      + (notes.length ? notes.map(({ embed }) => this.numberOf(embed)).join() : '');
  }

  // The paragraphs of a style, by its name or, for headings, its level; by index.
  styled(name: string): readonly number[] {
    let found = this.#styled.get(name);
    if (!found) {
      const { styles, body } = this.document, wanted = (/^[1-9]$/.test(name) ? `heading ${name}` : name).toLowerCase();
      const ids = new Set(Object.keys(styles).filter((id) => styles[id]!.type === 'paragraph'
        && (id.toLowerCase() === wanted || styles[id]!.name.toLowerCase() === wanted)));
      found = body.blocks.flatMap((block, i) => (isParagraph(block) && ids.has(block.props.style ?? '')
        && block.content.some(({ text }) => text?.trim()) ? [i] : []));
      this.#styled.set(name, found);
    }
    return found;
  }
  labelOf(index: number): string { return this.#labels.paragraphs.get(index)?.text ?? ''; }

  // The numbers beside lines have a style of their own.
  get lineNumberStyle(): TextStyle {
    const { document } = this, style = Object.entries(document.styles).find(([, { name }]) => name === 'line number')?.[0];
    return (this.#lineNumberStyle ??= resolveRun(document, style === undefined ? NONE : { style }, resolveParagraph(document, NONE)).style);
  }

  numberOf(note: Note): string { return note.mark ?? this.#notes.numberOf(note); }

  // Those that come after the last section, or after a section that has its own at its end.
  endnotes(section: number): readonly NoteReference[] { return this.#notes.endnotesAfter(section); }

  // Of the page that begins with this block.
  pageNumber(value: number, { pageNumbers: { format, chapterStyle, chapterSeparator } = {} }: SectionProps, block: number): PageNumber {
    const text = format ? formatNumber(value, format) : String(value), chapter = chapterStyle ? this.#chapter(chapterStyle, block) : '';
    return { value, text: chapter ? `${chapter}${CHAPTER_SEPARATORS[chapterSeparator ?? 'hyphen'] ?? '-'}${text}` : text };
  }

  // The number of the heading the block is, or comes after: '2.1' of 'Section 2.1:'.
  #chapter(level: number, block: number): string {
    const heading = this.styled(String(level)).findLast((index) => index <= block);
    return heading === undefined ? '' : /([\p{L}\p{N}](?:[^\s]*[\p{L}\p{N}])?)[^\p{L}\p{N}]*$/u.exec(this.labelOf(heading))?.[1] ?? '';
  }
}

const CHAPTER_SEPARATORS: Readonly<Record<string, string>> = { hyphen: '-', period: '.', colon: ':', emDash: '\u2014', enDash: '\u2013' };

// Whether two versions of a text differ in nothing that numbers of lists and notes go by.
const countsAlike = (before: readonly Block[], after: readonly Block[]): boolean => before.length === after.length
  && before.every((block, i) => {
  const now = after[i]!;
  return block === now || (isParagraph(block) && isParagraph(now) && block.props === now.props && !notesIn(block).length
    && !notesIn(now).length);
});

// ---- formats ----

// What a section says of its text.
interface Given {
  readonly key: string;                    // the same for those that are the same
  readonly grid?: Grid;
  readonly upright?: boolean;              // the text runs down, but letters of East Asia do not lie on their side
}
// The document grid: how high lines are, and either how much is added to each character or how wide the units are that
// those of East Asia stand in.
interface Grid {
  readonly pitch?: number;
  readonly add?: number;
  readonly unit?: number;
}
const NOTHING_GIVEN: Given = { key: '' }, givesNothing = (): Given => NOTHING_GIVEN;
const givenOf = (grid: Grid | undefined, upright: boolean): Given => (grid || upright
  ? { key: JSON.stringify([grid, upright]), ...(grid && { grid }), ...(upright && { upright }) } : NOTHING_GIVEN);

// `usual`: the size of text in the default style, which the grid's characters are counted in.
function gridOf({ grid: { type, linePitch: pitch, characterSpace = 0 } = {} }: SectionProps, usual: number): Grid | undefined {
  if (!type) return undefined;
  return { ...(pitch && { pitch }), ...(type === 'linesAndCharacters' && characterSpace && { add: characterSpace }),
    ...(type === 'snapToCharacters' && { unit: Math.max(usual + characterSpace, 1) }) };
}
// In tables lines keep their height, characters do not.
const gridInCells = ({ add, unit }: Grid = {}): Grid | undefined => (add || unit ? { ...(add && { add }), ...(unit && { unit }) } : undefined);

const spaced = new WeakMap<TextStyle, TextStyle>();
function inGrid(style: TextStyle, { add }: Grid = {}): TextStyle {
  if (!add || style.offGrid) return style;
  const spacing = (style.spacing ?? 0) + add;
  let result = spaced.get(style);
  if (result?.spacing !== spacing) spaced.set(style, (result = { ...style, spacing }));
  return result!;
}

// Where a text is, as far as it matters to its formats.
interface Around {
  readonly labels: TextLabels | undefined;
  readonly place?: Place | undefined;      // the cell it is in
  readonly given: (index: number) => Given;
  readonly ownNumber?: string;             // of the note it is
}

interface Remembered {
  readonly place: Place | undefined;
  readonly stamp: string;
  readonly group: readonly Block[];
  readonly format: BlockFormat;
}

const HTML_SPACE = 14, FIXED_HTML_SPACE = 5; // what "automatic" space above and below is
const REMEMBERED = 4;
const EMPTY: BlockFormat = Object.freeze({ kind: 'empty' });

// Applies styles to blocks. Lives as long as the styles stay the same, and knows nothing of the rest of the document.
class Formatter {
  readonly sheet: StyleSheet;
  readonly options: SourceOptions;
  readonly #formats = new WeakMap<Block, Remembered[]>();
  readonly #stories = new WeakMap<RichText, { readonly place: Place | undefined; readonly stamp: string; readonly story: Story }>();

  constructor(sheet: StyleSheet, options: SourceOptions) {
    this.sheet = sheet;
    this.options = options;
  }

  story(text: RichText, around: Around): Story {
    const stamps = text.blocks.map((block, i) => stampOf(block, i, around.labels));
    const stamp = [around.ownNumber, around.given(0).key, ...stamps].join('\n');
    const known = this.#stories.get(text);
    if (known && known.place === around.place && known.stamp === stamp) return known.story;
    const story = new TextStory(this, text, around);
    this.#stories.set(text, { place: around.place, stamp, story });
    return story;
  }

  format(text: RichText, index: number, around: Around): BlockFormat {
    const { blocks } = text, block = blocks[index]!;
    if (!isParagraph(block) && block.type !== 'table') return EMPTY;
    const group: Block[] = [block];
    if (isParagraph(block)) {
      if (index > 0 && this.#runsOn(blocks, index - 1)) return EMPTY;
      for (let last = index; this.#runsOn(blocks, last); last++) group.push(blocks[last + 1]!);
      if (group.length === 1 && blocks.length > 1 && !this.#markShown(block) && !this.#hasVisible(block)) return EMPTY;
    }
    const given = around.given(index), { place, labels } = around;
    const links = plainLinksOf(this.sheet.document, text);
    const stamp = [around.ownNumber, given.key, ...group.map((one, i) => stampOf(one, index + i, labels) + linksStamp(links, index + i))].join('\n');
    let known = this.#formats.get(block);
    if (!known) this.#formats.set(block, (known = []));
    const found = known.find((entry) => entry.place === place && entry.stamp === stamp && entry.group.length === group.length
      && entry.group.every((one, i) => one === group[i]));
    if (found) return found.format;
    const format = isParagraph(block)
      ? this.#paragraph(group as Paragraph[], index, around, given.grid, links)
      : this.#table(block as Table, labels?.tables.get(index), place, given);
    if (known.length >= REMEMBERED) known.shift();
    known.push({ place, stamp, group, format });
    return format;
  }

  // Whether the text of a paragraph goes on in the next one, for its mark is hidden or deleted.
  #runsOn(blocks: readonly Block[], index: number): boolean {
    const block = blocks[index];
    return isParagraph(block) && block.mark !== undefined && isParagraph(blocks[index + 1]) && !this.#markShown(block)
      && this.#hasVisible(block);
  }
  #markShown({ mark, props }: Paragraph): boolean {
    return !mark || props.section !== undefined || (!mark.hidden && isShown(mark, this.options.markup));
  }
  #hasVisible({ content }: Paragraph): boolean {
    return content.some(({ text, embed, props }) => !props.hidden && isShown(props, this.options.markup)
      && (embed ? TAKES_ROOM.has(embed.type) : !!text));
  }

  #paragraph(group: readonly Paragraph[], index: number, { place, ownNumber, labels }: Around, around: Grid | undefined,
    links: PlainLinks): ParagraphFormat {
    const last = group.at(-1)!, label = labels?.paragraphs.get(index + group.length - 1), { sheet, options } = this, { document } = sheet;
    const resolved = resolveParagraph(document, last.props, place), { pageless } = options,
      props = pageless ? narrowed(resolved.props, roomOf(pageless).width) : resolved.props;
    const grid = props.snapToGrid === false ? undefined : around, pitch = around?.pitch;
    const styleOf = (own: CharacterProps): TextStyle | undefined => {
      const { style, props: { hidden } } = resolveRun(document, own, resolved);
      if (hidden || !isShown(own, options.markup)) return undefined;
      return options.markup === 'all' && isChanged(own) ? markedStyle(style, own) : style;
    };
    const { equations, fonts } = options, math = document.settings.math;
    const context: InlineContext = {
      markup: options.markup, fieldCodes: options.fieldCodes, ...(ownNumber !== undefined && { ownNumber }),
      ...(labels?.fields.size && { numbers: (paragraph: number) => labels.fields.get(index + paragraph) }),
      ...(links.size && { plainLinks: (paragraph: number) => links.get(index + paragraph) }),
        indents: (props.indentStart ?? 0) + (props.indentEnd ?? 0),
      style: (own) => { const run = resolveRun(document, own, resolved); return { style: inGrid(run.style, grid), hidden: run.props.hidden === true }; },
      ...(equations && { equations: (inlines: readonly LayoutInline[], width: number | undefined) =>
        equations(inlines, { fonts, styleOf, ...(math !== undefined && { settings: math }), ...(width !== undefined && { width }) }) }),
    };
    const mark = resolveRun(document, last.mark ?? NONE, resolved).style;
    const base = baseOf(props, document, mark, label && this.#label(last, label, resolved), grid, options.hyphenate);
    let depends: Dependence = 'nothing';
    const made: { key: string; text: LayoutParagraph }[] = [];
    const text = (facts: PageFacts, width: number): LayoutParagraph => {
      const known = made.find((entry) => entry.key === keyOf(depends, facts, width));
      if (known) return known.text;
      const built = buildInlines(group, context, facts, width),
        result = { ...base, inlines: built.inlines, ...(built.noIndent && { indentFirst: 0 }) };
      depends = built.depends;
      if (made.length >= REMEMBERED) made.shift();
      made.push({ key: keyOf(depends, facts, width), text: result });
      return result;
    };
    const { floats, notes, clears } = contentsOf(group, (own) => !own.hidden && isShown(own, options.markup));
    const html = document.settings.compatibility.doNotUseHTMLParagraphAutoSpacing === true ? FIXED_HTML_SPACE : HTML_SPACE;
    const shading = shadingColor(props.shading, sheet.colors), borders = bordersOf(props), frame = frameOf(props);
    const marksChanges = options.markup === 'all' || options.markup === 'simple';
    return {
      kind: 'paragraph', props, text, dynamic: () => depends !== 'nothing', style: resolved.style ?? '', floats, notes, clears,
      before: spaceOf(props.spaceBefore, html, pitch), after: spaceOf(props.spaceAfter, html, pitch),
      ...(props.spaceBefore === 'auto' && { automaticBefore: true }), ...(props.spaceAfter === 'auto' && { automaticAfter: true }),
      ...(shading && { shading: solid(shading) }), ...(borders && { borders }), ...(frame && { frame }),
      ...(marksChanges && group.some(hasChanges) && { changed: true }),
    };
  }

  // Without pages rows get higher than they were made for, and none may cut off its text.
  #row(props: RowProps): RowProps {
    return this.options.pageless && props.height ? { ...props, height: { ...props.height, rule: 'atLeast' } } : props;
  }

  #label(paragraph: Paragraph, { text, picture, level }: Label, resolved: ResolvedParagraph): LayoutLabel {
    const { style } = resolveNumber(this.sheet.document, paragraph.mark, resolved),
      { width = style.size, height = style.size } = level.pictureSize ?? {};
    return {
      ...(picture === undefined ? { text } : { image: picture, width, height }), style,
      ...(level.align && { align: level.align }), ...(level.follow && { follow: level.follow }),
    };
  }

  #table(table: Table, labels: readonly (readonly (TextLabels | undefined)[])[] | undefined, around: Place | undefined,
    { grid, upright }: Given): TableFormat {
    const resolved = resolveTable(this.sheet.document, table, around), rtl = resolved.props.rtl === true, { markup } = this.options;
    return {
      kind: 'table', table, props: resolved.props, ...(around && { nested: true }),
      rows: resolved.rows.map((row, r) => ({
        props: isShown(row.props, markup) ? this.#row(row.props) : { ...row.props, hidden: true },
        cells: row.cells.map((cell, c): CellFormat => {
          const { margins = {} } = cell.props, gone = row.props.deleted ?? cell.props.deleted, changed = markup === 'all' ? gone
            ?? row.props.inserted ?? cell.props.inserted : undefined;
          const shading = changed ? (gone ? DELETED_CELL : INSERTED_CELL) : shadingColor(cell.props.shading, this.sheet.colors);
          const { direction } = cell.props, vertical = direction ? verticalOf(direction) : upright ? 'eastAsian' : undefined;
          const given = givenOf(gridInCells(grid), vertical !== undefined);
          return {
            props: cell.props, ...(vertical && { vertical }), story: this.story(table.rows[r]!.cells[c]!.content,
              { place: cell.place, labels: labels?.[r]?.[c], given: () => given }),
            ...(shading && { shading: solid(shading) }),
            margins: { top: margins.top ?? 0, bottom: margins.bottom ?? 0, left: (rtl ? margins.end : margins.start) ?? 0,
              right: (rtl ? margins.start : margins.end) ?? 0 },
          };
        }),
      })),
    };
  }
}

const NONE = Object.freeze({});
const INSERTED_CELL: Rgba = [204, 232, 245, 1], DELETED_CELL: Rgba = [250, 215, 222, 1]; // as Word colors them unless told otherwise
const TAKES_ROOM: ReadonlySet<string> = new Set(['drawing', 'math', 'ruby', 'footnote', 'endnote', 'noteMark', 'positionedTab',
  'clearingBreak', 'separator']);

const linksStamp = (links: PlainLinks, index: number): string => (links.has(index) ? `\f${[...links.get(index)!].join()}` : '');
const stampOf = (block: Block, index: number, labels: TextLabels | undefined): string => {
  if (!labels) return '';
  const own = labels.paragraphs.get(index)?.text ?? '', fields = labels.fields.get(index);
  if (own || fields) return fields ? `${own}\t${[...fields.values()].join('\t')}` : own;
  const cells = labels.tables.get(index);
  return cells ? (block as unknown as Table).rows.map((row, r) =>
    row.cells.map((cell, c) => cell.content.blocks.map((inner, i) =>
    stampOf(inner, i, cells[r]?.[c])).join('\v')).join('\t')).join('\n') : '';
};

const keyOf = (depends: Dependence, facts: PageFacts, width: number): string => {
  if (depends === 'nothing') return '';
  if (depends === 'text') return String(Math.random()); // made anew every time
  const page = `${facts.number.value} ${facts.number.text} ${facts.section} ${width}`;
  return depends === 'page' ? page : `${page} ${facts.pages} ${facts.sectionPages}`;
};

const hasChanges = ({ content, mark, props }: Paragraph): boolean => props.formatChange !== undefined
  || (mark !== undefined && isChanged(mark)) || content.some((inline) => isChanged(inline.props));

class TextStory implements Story {
  readonly text: RichText;
  readonly #formatter: Formatter;
  readonly #around: Around;
  readonly #formats: (BlockFormat | undefined)[] = [];

  constructor(formatter: Formatter, text: RichText, around: Around) {
    this.#formatter = formatter;
    this.text = text;
    this.#around = around;
  }

  format(index: number): BlockFormat { return (this.#formats[index] ??= this.#formatter.format(this.text, index, this.#around)); }
  dynamic(): boolean { return this.#formats.some((format) => format && isDynamic(format)); }
}

const isDynamic = (format: BlockFormat): boolean =>
  format.kind === 'paragraph' ? format.dynamic() : format.kind === 'table'
    && format.rows.some((row) => row.cells.some((cell) => cell.story.dynamic()));

// ---- a paragraph's own properties ----

const EAST_ASIAN = { hangingPunctuation: true, autoSpaceLatin: true, autoSpaceNumbers: true }; // unless the file says otherwise
const ZONE = 18;                           // so much may stay empty at the end of a line before a word is divided

function baseOf(
  props: ParagraphProps, { settings }: WordDocument, mark: TextStyle, label: LayoutLabel | undefined,
  { pitch = 0, unit }: Grid = {}, hyphenate: LayoutParagraph['hyphenate'],
): Omit<LayoutParagraph, 'inlines'> {
  const { compatibility, hyphenation } = settings, modern = Number(compatibility.compatibilityMode ?? 12) >= 15;
  return {
    mark,
    defaultTabSize: settings.defaultTabSize,
    ...pick(props, ['align', 'rtl', 'indentStart', 'indentEnd', 'indentFirst', 'lineSpacing', 'tabs', 'wordWrap',
      'eastAsianLineBreak', 'verticalAlign']),
    ...EAST_ASIAN, ...pick(props, ['hangingPunctuation', 'autoSpaceLatin', 'autoSpaceNumbers']),
    ...((settings.characterSpacing ?? 'none') !== 'none' && { compressPunctuation: true }),
    ...(label && { label }),
    ...((pitch || unit) && { grid: { pitch, ...(unit && { characters: unit }) } }),
    ...(hyphenate && hyphenation?.auto && !props.suppressHyphens && {
      hyphenate: hyphenation.caps === false ? butCapitals(hyphenate) : hyphenate,
      hyphenation: { zone: hyphenation.zone ?? ZONE, ...(hyphenation.consecutive && { consecutive: hyphenation.consecutive }) },
    }),
    compatibility: { lineHeight: 'word', shrinkSpaces: settings.shrinkSpaces ?? modern,
      expandBrokenLines: compatibility.doNotExpandShiftReturn !== true,
      tabsPastMargin: !modern },
  };
}

// On a narrow screen indents take a third of the width at most, and nothing leads out of it.
function narrowed(props: ParagraphProps, width: number): ParagraphProps {
  const { indentStart = 0, indentEnd = 0, indentFirst = 0, tabs } = props;
  const share = Math.min(1, width / 3 / Math.max(indentStart + indentEnd, 1)), first = indentFirst * share;
  return { ...props, indentStart: Math.max(indentStart * share, -first, 0), indentEnd: Math.max(indentEnd * share, 0), indentFirst: first,
    ...(tabs && { tabs: tabs.map((stop) => (stop.at > width ? { ...stop, at: width } : stop)) }) };
}

function pick<T extends object, K extends keyof T>(object: T, keys: readonly K[]): Pick<T, K> {
  const result: Partial<T> = {};
  for (const key of keys) if (object[key] !== undefined) result[key] = object[key];
  return result as Pick<T, K>;
}

const butCapitals = (hyphenate: NonNullable<LayoutParagraph['hyphenate']>): typeof hyphenate => (word, language) =>
  (word === word.toUpperCase() ? [] : hyphenate(word, language));

const spaceOf = (space: Spacing | undefined, html: number, pitch: number | undefined): number =>
  space === undefined ? 0 : typeof space === 'number' ? space : space === 'auto' ? html : space.lines * (pitch ?? 12);

function bordersOf(props: ParagraphProps): ParagraphBorders | undefined {
  const { borderTop: top, borderBottom: bottom, borderStart, borderEnd, borderBetween: between, borderBar: bar, rtl } = props;
  const left = rtl ? borderEnd : borderStart, right = rtl ? borderStart : borderEnd;
  const all = { ...(top && { top }), ...(bottom && { bottom }), ...(left && { left }), ...(right && { right }),
    ...(between && { between }), ...(bar && { bar }) };
  return Object.values(all).some((line) => line.style !== 'none' && line.style !== 'nil') ? all : undefined;
}

// ---- notes ----

type FoundNote = Within & { readonly embed: Note };
const isNote = (found: Within): found is FoundNote => found.embed.type === 'footnote' || found.embed.type === 'endnote';
const notesIn = (block: Block): readonly FoundNote[] => within(block).filter(isNote);

// The numbers of a document's notes, counted through it or through each section.
class NoteNumbers {
  readonly #numbers = new Map<Note, string>();
  readonly #endnotes: NoteReference[][];

  // `all`: footnotes too stand at the end, before the others.
  constructor({ body, settings }: WordDocument, { list, starts }: Sections, all: boolean) {
    const counts = { footnote: 0, endnote: 0 }, footnotes: NoteReference[] = [];
    this.#endnotes = list.map(() => []);
    for (const [s, { props }] of list.entries()) {
      const rules = { footnote: { ...settings.footnotes, ...props.footnotes },
        endnote: { format: 'lowerRoman', ...settings.endnotes, ...props.endnotes } };
      for (const type of ['footnote', 'endnote'] as const) if (s === 0
        || rules[type].restart === 'section') counts[type] = (rules[type].start ?? 1) - 1;
      const at = settings.endnotes?.position === 'sectionEnd' ? s : list.length - 1;
      for (let block = starts[s]!; block < starts[s + 1]!; block++) {
        for (const { embed: note, path } of notesIn(body.blocks[block]!)) {
          if (note.mark === undefined) this.#numbers.set(note, formatNumber(++counts[note.type], rules[note.type].format ?? 'decimal'));
          if (note.type === 'endnote') this.#endnotes[at]!.push({ note, place: { block, path } });
          else if (all) footnotes.push({ note, place: { block, path } });
        }
      }
    }
    this.#endnotes[0]!.unshift(...footnotes);
  }

  numberOf(note: Note): string { return this.#numbers.get(note) ?? note.mark ?? ''; }
  endnotesAfter(section: number): readonly NoteReference[] { return this.#endnotes[section] ?? []; }
}
