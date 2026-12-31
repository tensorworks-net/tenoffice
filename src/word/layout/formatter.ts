// Applies the styles of a document to its blocks. This lives as long as the styles stay the same, and knows nothing of the
// rest of the document. What it makes is remembered by the block, so that after an edit only the edited one is made again.
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { Rgba } from '../../core/color.ts';
import { letterLook } from '../../core/drawing/paint/letters.ts';
import type { PageEnvironment } from '../../core/paint/pages.ts';
import { solid } from '../../core/paint/scene.ts';
import { contentWidth, type LayoutInline, type LayoutLabel, type LayoutParagraph, type TextStyle } from '../../core/text/layout.ts';
import type { CharacterProps, ParagraphProps } from '../../core/text/properties.ts';
import { blockLength, isParagraph, type Block, type Paragraph, type RichText } from '../../core/text/text.ts';
import { frameOf, type RowProps, type Table, type TableRow, type WordDocument } from '../model.ts';
import {
  isOlder, plainLinksOf, resolveNumber, resolveParagraph, resolveRun, retyped, shadingColor, tableRows, withRows,
  type Label, type Place, type PlainLinks, type ResolvedParagraph, type ResolvedRow, type StyleSheet, type TextLabels,
} from '../resolve/index.ts';
import { followsText } from './anchors.ts';
import type { BlockFormat, CellFormat, PageFacts, ParagraphFormat, RowFormat, Story, TableFormat } from './format.ts';
import { givenOf, gridInCells, inGrid, type Given, type Grid } from './given.ts';
import { buildInlines, contentsOf, isChanged, isShown, markedStyle, type Dependence, type InlineContext, type Markup } from './inlines.ts';
import { notesIn, notesInRow, type NoteNumbers } from './note-numbers.ts';
import { baseOf, besideShadow, bordersOf, narrowed, spaceOf } from './paragraph.ts';
import { roomOf, type Pageless } from './stretch.ts';
import { turnOf, verticalOf } from './turn.ts';

export interface SourceOptions extends PageEnvironment {
  readonly markup: Markup;
  readonly fieldCodes: boolean;
  readonly pageless?: Pageless;
}

// Where a text is, as far as it matters to its formats.
export interface Around {
  readonly labels: TextLabels | undefined;
  readonly chapters?: true;                // the body, when its page numbers include chapter numbers
  readonly place?: Place | undefined;      // the cell it is in
  readonly fitText?: true;
  readonly given: (index: number) => Given;
  readonly ownNumber?: string;             // of the note it is
  readonly notes?: NoteNumbers;            // of the notes in it
  readonly beside?: Beside;
}
// The styles of the paragraphs before a cell and after it, in the order of the document.
interface Beside { readonly before: string | undefined; readonly after: string | undefined }

type TableLabels = readonly (readonly (TextLabels | undefined)[])[]; // by row, then by cell

interface Remembered {
  readonly place: Place | undefined;
  readonly stamp: string;
  readonly group: readonly Block[];
  readonly format: BlockFormat;
}

// What "automatic" space above and below is. Without HTML's rules Word goes by the number beside it, which is always 5 in what it writes,
// and that is space as any other: it does not vanish anywhere (asked of Word 2021 in cells, lists and at the top of pages).
const HTML_SPACE = 14, FIXED_HTML_SPACE = 5;
const REMEMBERED = 4;
const EMPTY: BlockFormat = Object.freeze({ kind: 'empty' });

export class Formatter {
  readonly sheet: StyleSheet;
  readonly options: SourceOptions;
  readonly #hidesByStyle: boolean;         // some of the styles hides its text
  readonly #linesInCells: boolean;          // keep to the document's grid, as an older Word could be told to have them
  readonly #formats = new WeakMap<Block, Remembered[]>();
  #ran: { readonly blocks?: readonly Block[]; readonly index?: number; readonly runs: boolean } = { runs: false }; // what `#runsOn` said last
  readonly #hidden = new Map<string, BlockFormat>(); // paragraphs of each style that take up no room
  readonly #rows = new WeakMap<ResolvedRow, { readonly stamp: string; readonly format: RowFormat }>();
  readonly #stories = new WeakMap<RichText, { readonly place: Place | undefined; readonly stamp: string; readonly story: Story }>();

  constructor(sheet: StyleSheet, options: SourceOptions) {
    const { settings, styles, defaults } = sheet.document;
    this.sheet = sheet;
    this.options = options;
    this.#linesInCells = settings.compatibility.adjustLineHeightInTable === true && isOlder(settings);
    this.#hidesByStyle = defaults.character.hidden === true || Object.values(styles).some(({ character }) => character?.hidden);
  }

  story(text: RichText, around: Around): Story {
    const stamp = [around.ownNumber, around.fitText, around.given(0).key, around.beside?.before, around.beside?.after, ...stampsOf(text, around.labels, around.notes)].join('\n');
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
      // The last mark in a cell cannot be hidden: Word shows an empty line there (word-hidden-paragraphs.docx HP2c).
      const isLast = index === blocks.length - 1 && (blocks.length === 1 || (around.place?.table !== undefined && this.sheet.document.settings.textRules !== 'writer'));
      if (group.length === 1 && !isLast && !this.#markShown(block) && !this.#hasVisible(block)) return this.#hiddenIn(this.#styleOf(block));
    }
    const given = around.given(index), { place, labels, notes } = around;
    const links = plainLinksOf(this.sheet.document, text);
    const stamps = group.map((one, i) => stampOf(one, index + i, labels) + linksStamp(links, index + i) + notesStamp(one, notes));
    // The same paragraph object can occur both before and after a chapter heading.
    // A field in the body can use this index directly, without walking all fields.
    if (around.chapters && group.some((one) => isParagraph(one) && one.content.some(({ embed }) => embed?.type === 'fieldStart')))
      stamps.push(`chapter ${index}`);
    const { before, after } = this.#beside(blocks, index, index + group.length, around.beside);
    const stamp = [around.ownNumber, around.fitText, given.key, before, after, ...stamps].join('\n');
    let known = this.#formats.get(block);
    if (!known) this.#formats.set(block, (known = []));
    const found = known.find((entry) => entry.place === place && entry.stamp === stamp && entry.group.length === group.length
      && entry.group.every((one, i) => one === group[i]));
    if (found) return found.format;
    const format = isParagraph(block)
      ? this.#paragraph(group as Paragraph[], index, { ...around, beside: { before, after } }, given, links)
      : this.#table(block as Table, labels?.tables.get(index), around, given, before, stamp);
    if (known.length >= REMEMBERED) known.shift();
    known.push({ place, stamp, group, format });
    return format;
  }

  // For contextual spacing a cell's first paragraph is compared with what comes before it in the document, in the first cell the
  // paragraph before the table, and its last with what comes after it. Every row ends with a mark in the default style
  // (word-stops-text.docx PB6). A table has to know it for its first cell, others only at the ends of a cell.
  #beside(blocks: readonly Block[], from: number, to: number, beside: Beside | undefined): Beside {
    if (this.sheet.document.settings.textRules === 'writer') return ALONE;
    return { before: from ? blocks[from]!.type === 'table' ? this.#styleOf(blocks[from - 1]) : undefined : beside?.before, after: to === blocks.length ? beside?.after : undefined };
  }
  #styleOf(block: Block | undefined): string | undefined {
    const { document: { styles }, paragraphStyle } = this.sheet, own = isParagraph(block) ? block.props.style : undefined;
    return own !== undefined && entryOf(styles, own) ? own : paragraphStyle;
  }

  #hiddenIn(style = ''): BlockFormat {
    let known = this.#hidden.get(style);
    if (!known) this.#hidden.set(style, (known = { kind: 'empty', style }));
    return known;
  }

  // Whether the text of a paragraph goes on in the next one, for its mark is hidden or deleted.
  #runsOn(blocks: readonly Block[], index: number): boolean {
    if (!isParagraph(blocks[index + 1])) return false;
    let runs = false;
    for (let at = index; at >= 0; at--) {  // with nothing shown it goes on what was begun before it
      if (this.#ran.blocks === blocks && this.#ran.index === at) { runs = this.#ran.runs; break; }
      const block = blocks[at];
      if (!isParagraph(block) || this.#markShown(block)) break;
      if ((runs = this.#hasVisible(block))) break;
    }
    this.#ran = { blocks, index, runs };
    return runs;
  }
  #markShown(paragraph: Paragraph): boolean {
    const { mark = NONE, props } = paragraph;
    return props.section !== undefined || (!this.#isHidden(paragraph, mark) && isShown(mark, this.options.markup));
  }
  #isHidden({ props }: Paragraph, own: CharacterProps): boolean {
    const { document } = this.sheet;
    return own.hidden ?? (this.#hidesByStyle && resolveRun(document, own, resolveParagraph(document, props)).props.hidden === true);
  }
  #hasVisible(paragraph: Paragraph): boolean {
    return paragraph.content.some(({ text, embed, props }) => !this.#isHidden(paragraph, props) && isShown(props, this.options.markup)
      && (embed ? TAKES_ROOM.has(embed.type) : !!text));
  }

  #paragraph(group: readonly Paragraph[], index: number, { place, ownNumber, labels, beside, fitText, chapters }: Around, { grid: around, turn: turnAround }: Given,
    links: PlainLinks): ParagraphFormat {
    const { sheet, options } = this, { document } = sheet, { pageless } = options, inWord = document.settings.textRules !== 'writer';
    // Several shown as one look like the first in Word, with its indents, tabs, borders and the space above it
    // (word-stops-hidden.docx HD1, word-stops-hidden2.docx HD15), and end like the last.
    const last = group.at(-1)!, named = inWord ? 0 : group.length - 1;
    // A cell still needs an end when its last paragraph mark is moved or deleted. Word takes a fresh one
    // with the document's defaults, even for spacing that the table style would normally override.
    const newEnd = inWord && place?.table && last.mark && !isShown(last.mark, options.markup);
    const all = group.map((block) => newEnd && block === last ? resolveParagraph(document, NONE) : resolveParagraph(document, block.props, place));
    const label = labels?.paragraphs.get(index + named), resolved = named === group.length - 1 ? all[named]! : joinedTo(all[0]!, all.at(-1)!);
    const own = besideShadow(indentedBy(document, group, resolved)),
      props = pageless ? narrowed(own, roomOf(pageless).width) : own;
    const framed = frameOf(props), ownTurn = framed && !framed.dropCap && !turnAround ? turnOf(props.frameDirection) : undefined, turn = turnAround ?? ownTurn;
    const grid = props.snapToGrid === false ? undefined : around, pitch = around?.pitch ?? around?.line;
    const styleOf = (own: CharacterProps): TextStyle | undefined => {
      const { style, props: { hidden } } = resolveRun(document, own, resolved, letterLook);
      if (hidden || !isShown(own, options.markup)) return undefined;
      return options.markup === 'all' && isChanged(own) ? markedStyle(style, own) : style;
    };
    const { equations, fonts } = options, math = document.settings.math;
    const context: InlineContext = {
      markup: options.markup, fieldCodes: options.fieldCodes, environment: options,
      ...(chapters && { bodyBlock: index }),
      ...(place?.table && { inCell: true }), ...(ownNumber !== undefined && { ownNumber }),
      ...(labels?.fields.size && { numbers: (paragraph: number) => labels.fields.get(index + paragraph) }),
      ...(links.size && { plainLinks: (paragraph: number) => links.get(index + paragraph) }),
      indents: (props.indentStart ?? 0) + (props.indentEnd ?? 0), ...(turn && { turn }),
      style: (own, paragraph) => {
        const { style, props: { hidden } } = resolveRun(document, own, inWord ? all[paragraph]! : resolved, letterLook);
        return { style: inGrid(style, grid), hidden: hidden === true };
      },
      ...(equations && { equations: (inlines: readonly LayoutInline[], width: number | undefined) =>
        equations(inlines, { fonts, styleOf, ...(math !== undefined && { settings: math }), ...(width !== undefined && { width }) }) }),
    };
    const mark = resolveRun(document, newEnd ? NONE : last.mark ?? NONE, inWord ? all.at(-1)! : resolved, letterLook).style;
    const usual = baseOf(props, document, mark, label && this.#label(group[named]!, label, resolved), grid, options.hyphenate),
      base = pageless ? { ...usual, compatibility: { ...usual.compatibility, tabsPastMargin: false } } : usual;
    const parts = inWord && all.length > 1 ? partsOf(group, all) : undefined;
    let depends: Dependence = 'nothing';
    const made: { key: string; text: LayoutParagraph }[] = [];
    const text = (facts: PageFacts, width: number): LayoutParagraph => {
      const known = depends !== 'text' && made.find((entry) => entry.key === keyOf(depends, facts, width, fitText));
      if (known) return known.text;
      const built = buildInlines(group, context, facts, width),
        paragraph = { ...base, inlines: built.inlines, ...(built.noIndent && { indentFirst: 0 }), ...(parts && { parts }) };
      const result = fitText && width > 0 ? fittedCellText(paragraph, width, fonts) : paragraph;
      depends = built.depends;
      // Text references are never reused. Asking for a cache key would read
      // the page totals and needlessly schedule another pass over every header.
      if (depends !== 'text') {
        if (made.length >= REMEMBERED) made.shift();
        made.push({ key: keyOf(depends, facts, width, fitText), text: result });
      }
      return result;
    };
    const { floats, notes, clears } = contentsOf(group, (own) => !own.hidden && isShown(own, options.markup));
    const isFixed = document.settings.compatibility.doNotUseHTMLParagraphAutoSpacing === true, html = isFixed ? FIXED_HTML_SPACE : HTML_SPACE;
    const shading = shadingColor(props.shading, sheet.colors), borders = bordersOf(props, document.settings.olderSpacing?.emptySides);
    // What is placed on the page has no place without pages: converted files have every line in such a frame.
    const vertical = ownTurn && verticalOf(props.frameDirection), frame = !framed || (pageless && !framed.dropCap && !followsText(framed.y)) ? undefined
      : { ...framed, ...(ownTurn && { turn: ownTurn }), ...(vertical && { vertical }), ...(props.suppressOverlap && { suppressOverlap: true }) };
    const marksChanges = options.markup === 'all' || options.markup === 'simple';
    const isSame = (style: string | undefined): boolean => props.contextualSpacing === true && style !== undefined && style === resolved.style;
    return {
      kind: 'paragraph', block: group[0]!, props, text, dynamic: () => depends !== 'nothing', style: resolved.style ?? '', floats, notes, clears,
      before: isSame(beside?.before) ? 0 : spaceOf(props.spaceBefore, html, pitch), after: isSame(beside?.after) ? 0 : spaceOf(props.spaceAfter, html, pitch),
      ...(!isFixed && props.spaceBefore === 'auto' && { automaticBefore: true }), ...(!isFixed && props.spaceAfter === 'auto' && { automaticAfter: true }),
      ...(shading && { shading: solid(shading) }), ...(borders && { borders }), ...(frame && { frame }), ...(turn && { turn }),
      ...(marksChanges && group.some(hasChanges) && { changed: true }),
    };
  }

  // Without pages rows get higher than they were made for, and none may cut off its text.
  #rowProps(props: RowProps): RowProps {
    return this.options.pageless && props.height ? { ...props, height: { ...props.height, rule: 'atLeast' } } : props;
  }

  #label(paragraph: Paragraph, { text, picture, level }: Label, resolved: ResolvedParagraph): LayoutLabel {
    const { style: base } = resolveNumber(this.sheet.document, paragraph.mark, resolved, letterLook),
      // In word-page-number-formats, Word borrows Thai list numbers from Angsana New.
      // The same numbers inside a Calibri paragraph are in Tahoma.
      fromCalibri = this.sheet.document.settings.textRules !== 'writer' && (base.font.complex ?? base.font.latin).toLowerCase() === 'calibri',
      blank = text === ' ' && (level.format === 'thaiLetters' ? 'Angsana New' :
        level.format === 'hindiVowels' || level.format === 'hindiConsonants' ? 'Mangal' : undefined),
      style = !fromCalibri ? base : blank ? { ...base, font: { latin: blank } }
        : /[\u0e00-\u0e7f]/.test(text) ? { ...base, font: { ...base.font, complex: 'Angsana New' } } : base,
      { width: own = style.size, height: high = style.size } = level.pictureSize ?? {};
    // In Word a picture is no larger than the letters it stands for (word-stops-lists2.docx LI20).
    const part = this.sheet.document.settings.textRules === 'writer' ? 1 : Math.min(1, style.size / Math.max(high, 0.1)), width = own * part, height = high * part;
    return {
      ...(picture === undefined ? { text } : { image: picture, width, height }), style,
      ...(level.align && { align: level.align }), ...(level.follow && { follow: level.follow }), ...(level.distance !== undefined && { distance: level.distance }), ...(level.room && { room: level.room }),
    };
  }

  #table(table: Table, labels: TableLabels | undefined, { place, notes }: Around, given: Given, before: string | undefined, stamp: string): TableFormat {
    const { props, row } = tableRows(this.sheet.document, table, place), edit = retyped(table);
    const old = edit && this.#formats.get(edit.before as unknown as Block)?.find((entry) => entry.place === place && entry.stamp === stamp)?.format as TableFormat | undefined;
    const rowAt = (r: number): RowFormat => this.#row(table.rows[r]!, row(r), props.rtl === true, labels?.[r], notes, given, r ? this.sheet.paragraphStyle : before);
    const { sheet: { document: { settings }, paragraphStyle } } = this;
    return { kind: 'table', table, props, ...(place && { nested: true }), ...(settings.textRules !== 'writer' && { begins: this.#firstStyle(table), ends: paragraphStyle }), rows: old ? withRows(old.rows, edit!.rows, rowAt) : table.rows.map((_, r) => rowAt(r)),
      ...(props.layout !== 'fixed' && settings.compatibility.autofitToFirstFixedWidthCell === true && { autofitToFirstFixedWidthCell: true }),
      ...(old && { edited: { before: new WeakRef(old), rows: edit!.rows } }) };
  }

  #firstStyle({ rows: [row] }: Table): string | undefined {
    const first = row?.cells[0]?.content.blocks[0];
    return first?.type === 'table' ? this.#firstStyle(first as Table) : this.#styleOf(first);
  }

  // Word hides a row that is to be hidden only if all text in it is hidden too, and the marks of all its paragraphs (AcademicLetter_TP10067035.dotx,
  // and asked with seven rows). Without the marks of what was deleted, rows stay whose text is all gone; only one that is itself deleted is not there.
  #showsAnything({ cells }: TableRow, resolved: ResolvedRow): boolean {
    const { document } = this.sheet, shows = (blocks: readonly Block[], place: Place): boolean => blocks.some((block) => {
      if (!isParagraph(block)) return (block as unknown as Table).rows?.some((row) => row.cells.some(({ content }) => shows(content.blocks, place))) ?? false;
      const around = resolveParagraph(document, block.props, place);
      return this.#markShown(block) || this.#hasVisible({ ...block, content: block.content.filter(({ props }) => !resolveRun(document, props, around).props.hidden) });
    });
    return cells.some(({ content }, c) => shows(content.blocks, resolved.cells[c]!.place));
  }

  // The same object for a row that was not edited, in all versions of its table.
  #row(source: TableRow, resolved: ResolvedRow, rtl: boolean, labels: TableLabels[number] | undefined, notes: NoteNumbers | undefined,
    { key, grid, upright, turn }: Given, before: string | undefined): RowFormat {
    const stamp = `${key}\n${before}\n` + (labels?.some(Boolean) || (notes && notesInRow(source).length)
      ? source.cells.map(({ content }, c) => stampsOf(content, labels?.[c], notes).join('\n')).join('\t') : '');
    const known = this.#rows.get(resolved);
    if (known?.stamp === stamp) return known.format;
    const { props } = resolved, { markup } = this.options, base = this.#linesInCells ? grid : gridInCells(grid);
    // In Word even w:start and w:end are physical left and right for cell margins.
    const reverseMargins = rtl && this.sheet.document.settings.textRules === 'writer';
    const { cells } = source, styleOf = (c: number, at: 0 | -1): string | undefined => (cells[c] ? this.#styleOf(cells[c].content.blocks.at(at)) : this.sheet.paragraphStyle);
    const format: RowFormat = {
      props: !isShown(props, markup) ? { ...props, hidden: true } : this.#rowProps(props.hidden && this.#showsAnything(source, resolved) ? { ...props, hidden: false } : props),
      cells: resolved.cells.map((cell, c): CellFormat => {
        const { margins = {} } = cell.props, gone = props.deleted ?? cell.props.deleted, changed = markup === 'all' ? gone
          ?? props.inserted ?? cell.props.inserted : undefined;
        const shading = changed ? (gone ? DELETED_CELL : INSERTED_CELL) : shadingColor(cell.props.shading, this.sheet.colors);
        const { direction } = cell.props, vertical = direction ? verticalOf(direction) : upright ? 'eastAsian' : undefined;
        const given = givenOf(base, vertical !== undefined, direction ? turnOf(direction) : turn);
        return {
          props: cell.props, ...(vertical && { vertical }), story: this.story(source.cells[c]!.content,
            { place: cell.place, labels: labels?.[c], given: () => given, ...(cell.props.fitText && { fitText: true }), ...(notes && { notes }),
              beside: { before: c ? styleOf(c - 1, -1) : before, after: styleOf(c + 1, 0) } }),
          ...(shading && { shading: solid(shading) }), ...(cell.parted && { parted: cell.parted }),
          margins: { top: margins.top ?? 0, bottom: margins.bottom ?? 0, left: (reverseMargins ? margins.end : margins.start) ?? 0,
            right: (reverseMargins ? margins.start : margins.end) ?? 0 },
        };
      }),
    };
    this.#rows.set(resolved, { stamp, format });
    return format;
  }

  // Formats a table row by row, after which `format` has next to nothing to do.
  *preparing({ blocks }: RichText, index: number, around: Around): Generator<void, void> {
    const table = blocks[index] as Table, { props, row } = tableRows(this.sheet.document, table, around.place), labels = around.labels?.tables.get(index);
    const { before } = this.#beside(blocks, index, index + 1, around.beside);
    for (const [r, own] of table.rows.entries()) {
      this.#row(own, row(r), props.rtl === true, labels?.[r], around.notes, around.given(index), r ? this.sheet.paragraphStyle : before);
      yield;
    }
  }
}

const NONE = Object.freeze({});
const ALONE: Beside = { before: undefined, after: undefined };
const INSERTED_CELL: Rgba = [204, 232, 245, 1], DELETED_CELL: Rgba = [250, 215, 222, 1]; // as Word colors them unless told otherwise
const TAKES_ROOM: ReadonlySet<string> = new Set(['drawing', 'math', 'ruby', 'footnote', 'endnote', 'noteMark', 'positionedTab',
  'clearingBreak', 'separator']);

export const linksStamp = (links: PlainLinks, index: number): string => (links.has(index) ? `\f${[...links.get(index)!].join()}` : '');
export const notesStamp = (block: Block, notes: NoteNumbers | undefined): string =>
  (notes ? notesIn(block).map(({ embed }) => notes.numberOf(embed)).join() : '');
const stampsOf = ({ blocks }: RichText, labels: TextLabels | undefined, notes: NoteNumbers | undefined): readonly string[] =>
  blocks.map((block, i) => stampOf(block, i, labels) + notesStamp(block, notes));
export const stampOf = (block: Block, index: number, labels: TextLabels | undefined): string => {
  if (!labels) return '';
  const own = labels.paragraphs.get(index)?.text ?? '', fields = labels.fields.get(index);
  if (own || fields) return fields ? `${own}\t${[...fields.values()].join('\t')}` : own;
  const cells = labels.tables.get(index);
  if (!cells) return '';
  const stampIn = ({ blocks }: RichText, r: number, c: number): string => blocks.map((one, i) => stampOf(one, i, cells[r]?.[c])).join('\v');
  return (block as unknown as Table).rows.map((row, r) => row.cells.map(({ content }, c) => stampIn(content, r, c)).join('\t')).join('\n');
};

// Word leaves about a point at the end of a fitted cell. It spreads short text and narrows
// long text to fill that width. At about 15% of the original width the text wraps again.
function fittedCellText(paragraph: LayoutParagraph, width: number, fonts: SourceOptions['fonts']): LayoutParagraph {
  const { inlines, indentStart = 0, indentEnd = 0, indentFirst = 0 } = paragraph;
  if (paragraph.label || !inlines.length) return paragraph;
  // A bookmark beside the text takes no room. An object between runs would split the fitted range.
  const first = inlines.findIndex((part) => 'text' in part), last = inlines.findLastIndex((part) => 'text' in part);
  if (first < 0 || inlines.some((part, i) => 'text' in part ? part.hidden || part.style.fit || part.text.includes('\t')
    : (i > first && i < last) || 'width' in part || 'tab' in part || 'shows' in part)) return paragraph;
  const indents = indentStart + indentEnd + indentFirst, fit = { width: Math.max(1, width - indents - 1) };
  const wraps = (contentWidth(paragraph, fonts).max - indents) * 0.15 > fit.width;
  return { ...paragraph, inlines: inlines.map((part) => ({ ...part, style: wraps
    ? { ...part.style, scale: (part.style.scale ?? 1) * 0.15 } : { ...part.style, fit } })) };
}

// What a text that shows something of its page is remembered by. One that quotes other text is made anew every time.
const keyOf = (depends: Dependence, facts: PageFacts, width: number, fitText?: true): string => {
  if (depends === 'nothing') return fitText ? String(width) : '';
  const page = `${facts.number.value} ${facts.number.text} ${facts.section} ${width}${facts.styled ? ' header' : ''}`;
  return depends === 'page' ? page : `${page} ${facts.pages} ${facts.sectionPages}`;
};

// Characters that the first line is indented by, or hangs by, are as wide as the paragraph's first text is high, those of the
// other indents as its style's (word-paragraph-formats.docx C5, C11, C13).
function indentedBy(document: WordDocument, group: readonly Paragraph[], resolved: ResolvedParagraph): ParagraphProps {
  const { props, firstChars, text: { props: { size: usual = 10 } } } = resolved, first = firstChars && group[0]!.content.find(({ text }) => text);
  const size = first ? resolveRun(document, first.props, resolved).props.size ?? usual : usual, more = (firstChars ?? 0) * (size - usual);
  return more ? { ...props, indentFirst: (props.indentFirst ?? 0) + more, ...(firstChars! < 0 && { indentStart: (props.indentStart ?? 0) - more }) } : props;
}

// Where the text of each paragraph but the first begins, if they are not all spaced alike.
function partsOf(group: readonly Paragraph[], all: readonly ResolvedParagraph[]): LayoutParagraph['parts'] {
  if (all.every(({ props }) => equal(props.lineSpacing, all[0]!.props.lineSpacing))) return undefined;
  let start = 0;
  return group.slice(0, -1).map((paragraph, i) => ({ start: (start += blockLength(paragraph)), lineSpacing: all[i + 1]!.props.lineSpacing }));
}
const joinedTo = (first: ResolvedParagraph, { props }: ResolvedParagraph): ResolvedParagraph =>
  ({ ...first, props: { ...first.props, spaceAfter: props.spaceAfter, keepWithNext: props.keepWithNext, section: props.section } });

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

  // Makes the format of a table in steps of a row.
  *preparing(index: number): Generator<void, void> {
    if (this.text.blocks[index]?.type === 'table') yield* this.#formatter.preparing(this.text, index, this.#around);
  }
}

export const isDynamic = (format: BlockFormat): boolean =>
  format.kind === 'paragraph' ? format.dynamic() : format.kind === 'table'
    && format.rows.some((row) => row.cells.some((cell) => cell.story.dynamic()));
