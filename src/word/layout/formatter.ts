// Applies the styles of a document to its blocks. This lives as long as the styles stay the same, and knows nothing of the
// rest of the document. What it makes is remembered by the block, so that after an edit only the edited one is made again.
import type { Rgba } from '../../core/color.ts';
import type { Painters } from '../../core/drawing/paint/load.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { solid } from '../../core/paint/scene.ts';
import type { LayoutInline, LayoutLabel, LayoutParagraph, TextStyle } from '../../core/text/layout.ts';
import type { CharacterProps } from '../../core/text/properties.ts';
import { isParagraph, type Block, type Paragraph, type RichText } from '../../core/text/text.ts';
import { frameOf, type RowProps, type Table } from '../model.ts';
import {
  plainLinksOf, resolveNumber, resolveParagraph, resolveRun, resolveTable, shadingColor,
  type Label, type Place, type PlainLinks, type ResolvedParagraph, type StyleSheet, type TextLabels,
} from '../resolve/index.ts';
import { followsText } from './anchors.ts';
import type { BlockFormat, CellFormat, PageFacts, ParagraphFormat, Story, TableFormat } from './format.ts';
import { givenOf, gridInCells, inGrid, type Given, type Grid } from './given.ts';
import { buildInlines, contentsOf, isChanged, isShown, markedStyle, type Dependence, type InlineContext, type Markup } from './inlines.ts';
import { notesIn, type NoteNumbers } from './note-numbers.ts';
import { baseOf, bordersOf, narrowed, spaceOf } from './paragraph.ts';
import { roomOf, type Pageless } from './stretch.ts';
import { verticalOf } from './turn.ts';

export interface SourceOptions extends Painters {
  readonly fonts: Fonts;
  readonly markup: Markup;
  readonly fieldCodes: boolean;
  readonly hyphenate?: LayoutParagraph['hyphenate'];
  readonly pageless?: Pageless;
}

// Where a text is, as far as it matters to its formats.
export interface Around {
  readonly labels: TextLabels | undefined;
  readonly place?: Place | undefined;      // the cell it is in
  readonly given: (index: number) => Given;
  readonly ownNumber?: string;             // of the note it is
  readonly notes?: NoteNumbers;            // of the notes in it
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

export class Formatter {
  readonly sheet: StyleSheet;
  readonly options: SourceOptions;
  readonly #formats = new WeakMap<Block, Remembered[]>();
  readonly #stories = new WeakMap<RichText, { readonly place: Place | undefined; readonly stamp: string; readonly story: Story }>();

  constructor(sheet: StyleSheet, options: SourceOptions) {
    this.sheet = sheet;
    this.options = options;
  }

  story(text: RichText, around: Around): Story {
    const stamps = text.blocks.map((block, i) => stampOf(block, i, around.labels) + notesStamp(block, around.notes));
    const stamp = [around.ownNumber, around.given(0).key, ...stamps].join('\n');
    const known = this.#stories.get(text);
    if (known && known.place === around.place && known.stamp === stamp) return known.story;
    const story = new TextStory(this, text, around);
    this.#stories.set(text, { place: around.place, stamp, story });
    return story;
  }

  format(text: RichText, index: number, around: Around): BlockFormat {
    const { blocks } = text, block = blocks[index];
    if (!block || (!isParagraph(block) && block.type !== 'table')) return EMPTY;
    const group: Block[] = [block];
    if (isParagraph(block)) {
      if (index > 0 && this.#runsOn(blocks, index - 1)) return EMPTY;
      for (let last = index; this.#runsOn(blocks, last); last++) group.push(blocks[last + 1]!);
      if (group.length === 1 && blocks.length > 1 && !this.#markShown(block) && !this.#hasVisible(block)) return EMPTY;
    }
    const given = around.given(index), { place, labels, notes } = around;
    const links = plainLinksOf(this.sheet.document, text);
    const stamps = group.map((one, i) => stampOf(one, index + i, labels) + linksStamp(links, index + i) + notesStamp(one, notes));
    const stamp = [around.ownNumber, given.key, ...stamps].join('\n');
    let known = this.#formats.get(block);
    if (!known) this.#formats.set(block, (known = []));
    const found = known.find((entry) => entry.place === place && entry.stamp === stamp && entry.group.length === group.length
      && entry.group.every((one, i) => one === group[i]));
    if (found) return found.format;
    const format = isParagraph(block)
      ? this.#paragraph(group as Paragraph[], index, around, given.grid, links)
      : this.#table(block as Table, labels?.tables.get(index), around, given);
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
      style: (own) => {
        const { style, props: { hidden } } = resolveRun(document, own, resolved);
        return { style: inGrid(style, grid), hidden: hidden === true };
      },
      ...(equations && { equations: (inlines: readonly LayoutInline[], width: number | undefined) =>
        equations(inlines, { fonts, styleOf, ...(math !== undefined && { settings: math }), ...(width !== undefined && { width }) }) }),
    };
    const mark = resolveRun(document, last.mark ?? NONE, resolved).style;
    const usual = baseOf(props, document, mark, label && this.#label(last, label, resolved), grid, options.hyphenate),
      base = pageless ? { ...usual, compatibility: { ...usual.compatibility, tabsPastMargin: false } } : usual;
    let depends: Dependence = 'nothing';
    const made: { key: string; text: LayoutParagraph }[] = [];
    const text = (facts: PageFacts, width: number): LayoutParagraph => {
      const known = depends !== 'text' && made.find((entry) => entry.key === keyOf(depends, facts, width));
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
    const shading = shadingColor(props.shading, sheet.colors), borders = bordersOf(props), own = frameOf(props);
    // What is placed on the page has no place without pages: converted files have every line in such a frame.
    const frame = pageless && own && !own.dropCap && !followsText(own.y) ? undefined : own;
    const marksChanges = options.markup === 'all' || options.markup === 'simple';
    return {
      kind: 'paragraph', block: group[0]!, props, text, dynamic: () => depends !== 'nothing', style: resolved.style ?? '', floats, notes, clears,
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
      ...(level.align && { align: level.align }), ...(level.follow && { follow: level.follow }), ...(level.distance !== undefined && { distance: level.distance }),
    };
  }

  #table(table: Table, labels: readonly (readonly (TextLabels | undefined)[])[] | undefined, { place: around, notes }: Around,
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
              { place: cell.place, labels: labels?.[r]?.[c], given: () => given, ...(notes && { notes }) }),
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

export const linksStamp = (links: PlainLinks, index: number): string => (links.has(index) ? `\f${[...links.get(index)!].join()}` : '');
export const notesStamp = (block: Block, notes: NoteNumbers | undefined): string =>
  (notes ? notesIn(block).map(({ embed }) => notes.numberOf(embed)).join() : '');
export const stampOf = (block: Block, index: number, labels: TextLabels | undefined): string => {
  if (!labels) return '';
  const own = labels.paragraphs.get(index)?.text ?? '', fields = labels.fields.get(index);
  if (own || fields) return fields ? `${own}\t${[...fields.values()].join('\t')}` : own;
  const cells = labels.tables.get(index);
  if (!cells) return '';
  const stampIn = ({ blocks }: RichText, r: number, c: number): string => blocks.map((one, i) => stampOf(one, i, cells[r]?.[c])).join('\v');
  return (block as unknown as Table).rows.map((row, r) => row.cells.map(({ content }, c) => stampIn(content, r, c)).join('\t')).join('\n');
};

// What a text that shows something of its page is remembered by. One that quotes other text is made anew every time.
const keyOf = (depends: Dependence, facts: PageFacts, width: number): string => {
  if (depends === 'nothing') return '';
  const page = `${facts.number.value} ${facts.number.text} ${facts.section} ${width}`;
  return depends === 'page' ? page : `${page} ${facts.pages} ${facts.sectionPages}`;
};

const hasChanges = ({ content, mark, props }: Paragraph): boolean => props.formatChange !== undefined
  || (mark !== undefined && isChanged(mark)) || content.some((inline) => isChanged(inline.props));

export class TextStory implements Story {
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

export const isDynamic = (format: BlockFormat): boolean =>
  format.kind === 'paragraph' ? format.dynamic() : format.kind === 'table'
    && format.rows.some((row) => row.cells.some((cell) => cell.story.dynamic()));
