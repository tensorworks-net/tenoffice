// What everything in a layout shares: the document with its styles applied, the fonts, how this document wants things
// done, and the memory of what has been measured. The memory is keyed by the objects that were measured, so it stays
// good from one version of a document to the next, where all but what was edited are the same objects.
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { paintingWith, type Painters } from '../../core/drawing/paint/load.ts';
import { entryOf } from '../../core/entries.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import { inDots } from '../../core/fonts/in-dots.ts';
import {
  contentWidth, layoutParagraph, type ContentWidth, type LayoutOptions, type LayoutParagraph, type LineRegion,
  type ParagraphLayout, type TextStyle,
} from '../../core/text/layout.ts';
import type { ParagraphProps } from '../../core/text/properties.ts';
import { embedded, isParagraph, paragraph, plainText, richText, type RichText } from '../../core/text/text.ts';
import type { InlineDrawing, OlderSpacing, Separator, WordDocument, WordEmbed } from '../model.ts';
import { firstLine } from './breaks.ts';
import type { Flowed } from './flow.ts';
import { layCell } from './shape-columns.ts';
import type { Extents, PageFacts, RowFormat, Story, TableFormat } from './format.ts';
import { isOlder, isOn } from '../resolve/index.ts';
import type { Formatter } from './formatter.ts';
import { sizeOfObject } from './objects.ts';
import type { Turn } from './turn.ts';
import { shapeSize, type Size } from './shapes.ts';
import type { Source } from './source.ts';
import { done, measuring, type MeasuredRow, type MeasuredTable } from './measure-table.ts';
import type { StoryFragment } from './types.ts';

export interface Memory {
  readonly lines: WeakMap<LayoutParagraph, { readonly width: number; readonly from: number; readonly vertical: Vertical;
    readonly layout: ParagraphLayout }[]>;
  readonly widths: WeakMap<LayoutParagraph, ContentWidth>;
  readonly cells: WeakMap<Story, { readonly width: number; readonly vertical: Vertical; readonly isCell: boolean; readonly flowed: Flowed }>;
  readonly rows: WeakMap<RowFormat, MeasuredRow>;
  readonly tables: WeakMap<TableFormat, { readonly available: number; readonly measured: MeasuredTable }>;
}
// Text that runs down the page, with the letters of East Asia (or all of them) upright in it.
export type Vertical = LayoutOptions['vertical'];

export const emptyMemory = (): Memory => ({ lines: new WeakMap(), widths: new WeakMap(), cells: new WeakMap(), rows: new WeakMap(),
  tables: new WeakMap() });

// Gaps beside what floats, whatever that is: Word 2021 puts text into those of a quarter of an inch, not of 17.5 points, Writer into any in which
// a word goes. Until Word 2010's mode text beside a frame needs an inch (71 is too little, 73 enough). Without pages, in a window that nobody
// has made the document for, they are to be readable.
const NARROWEST = 18, WRITERS_NARROWEST = 6, READABLE = 54, BESIDE_OLDER_FRAMES = 72;
const SMALL = 48;
const REMEMBERED = 4; // layouts of one paragraph: columns of different widths, the rest of it on the next page

// The same object for all versions of a document that have the same looks and pictures: what has been painted goes by it.
const environments = new WeakMap<Formatter, Pick<WordDocument, 'theme' | 'media'> & { readonly environment: DrawingEnvironment }>();
function environmentOf({ document: { theme, media, fonts: names, settings }, options, formatter }: Source): DrawingEnvironment {
  const known = environments.get(formatter);
  if (known && known.theme === theme && known.media === media) return known.environment;
  const { fonts, drawings } = options, environment: DrawingEnvironment = { fonts, theme, colors: formatter.sheet.colors,
    ...(options.warp && settings.textRules !== 'writer' && { wordFonts: { media, ...(names && { fonts: names }) } }),
    ...(drawings && { images: (id) => drawings.sizeOf(entryOf(media, id)) }), ...paintingWith(options, media, { transparentCharts: true }) };
  environments.set(formatter, { theme, media, environment });
  return environment;
}

export class Context {
  readonly document: WordDocument;
  readonly source: Source;
  readonly fonts: Fonts;
  readonly memory: Memory;
  readonly olderSpacing: OlderSpacing;
  readonly addsSpacing: boolean;           // space below one paragraph and above the next: both, instead of the larger
  readonly breakTakesMark: boolean;        // a page break at the end of a paragraph takes the paragraph's mark along, if the document says so, until Word 2010
  readonly tableTextLinesUp: boolean;      // the text in a table, not its border, is in line with the text around it
  readonly spacesNotes: boolean;           // the line above endnotes has the space above it that the document gives it
  readonly looksPastFloats: boolean;       // the mark of a section break has no line below text, also with tables or frames between them that float
  readonly breaksTakeRoom: boolean;        // a line with nothing but a column break makes its section higher, since Word 2013
  readonly headersGoOver: boolean;         // the text of headers and footers goes around nothing that floats in them, until Word 2010 (asked with 42)
  readonly drawingsHangOver: boolean;      // into the margin below, also those that text goes around, until Word 2010
  readonly drawingsMoveUp: boolean;        // from there to the end of the text, if they are below the line of their anchor then: since Word 2013
  readonly drawingsLeavePaper: boolean;    // those that no text goes around: Word
  readonly tablesFillMargin: boolean;      // tables placed on the page go on to its edge before they are broken
  readonly drawingsLeaveCells: boolean;    // those that say so are placed on the page, not in the cell they are anchored in
  readonly rowsLeaveOutMargins: boolean;   // the heights that rows are given
  readonly narrowestGap: number;           // that text goes into, beside what floats
  readonly leastBesideFrames: number;      // and beside frames, but for drop caps
  readonly headersKeepLine: boolean;       // where header rows are repeated their lower line takes room above the next row
  readonly keepsHeaders: boolean;          // header rows stay together where the table begins, and with the first row below them
  readonly breaksFloatingTables: boolean;
  readonly addsBelowBoxes: boolean;        // what a multiple of the line height adds to the last line of a paragraph is below its borders, as Writer has it
  readonly countsMargins: boolean;         // drawings have their margins also in a line and where they are aligned; and that with all the height of a paragraph, not with its top: Writer
  readonly spacesColumns: boolean;         // columns below other text all begin below the space above their first paragraph, and the space below their last one is below all: Writer
  readonly notesByColumn: boolean;         // footnotes below the text of their own column, through Word 2010 and in Writer
  readonly spacesAfterBreaks: boolean;     // the space above a paragraph counts also at the top of a page that it begins itself (`pageBreakBefore`), until Word 2010; in Writer after every break
  readonly countsAcrossBreaks: boolean;    // after a page break the space above a paragraph is less by that below the last one, but in Writer
  readonly textGoesOnBeside: boolean;      // beside a floating table that is broken: else it is on the page with the last of it
  readonly keepsWordsOnPage: boolean;      // a line that ends in a divided word is not the last on a page
  readonly pageless: boolean;              // see `stretch.ts`
  readonly environment: DrawingEnvironment; // without the text in shapes, which depends on the page
  readonly drawings: Painters['drawings']; // absent: loaded by nobody yet

  constructor(source: Source, memory: Memory) {
    this.source = source;
    this.document = source.document;
    this.memory = memory;
    const { compatibility, olderSpacing = {}, textRules } = source.document.settings;
    this.fonts = textRules === 'writer' ? inDots(source.options.fonts) : source.options.fonts;
    this.olderSpacing = olderSpacing;
    this.addsSpacing = compatibility.doNotUseHTMLParagraphAutoSpacing === true;
    const older = isOlder(source.document.settings);
    this.breakTakesMark = older && compatibility.splitPgBreakAndParaMark === true;
    this.tableTextLinesUp = this.tablesFillMargin = this.drawingsLeaveCells = this.rowsLeaveOutMargins = older;
    this.narrowestGap = source.options.pageless ? READABLE : textRules === 'writer' ? WRITERS_NARROWEST : NARROWEST;
    this.breaksTakeRoom = !older;
    this.headersGoOver = this.drawingsHangOver = older && textRules !== 'writer';
    this.drawingsMoveUp = !older && textRules !== 'writer';
    this.drawingsLeavePaper = textRules !== 'writer';
    this.leastBesideFrames = this.headersGoOver ? BESIDE_OLDER_FRAMES : 0;
    this.looksPastFloats = this.spacesNotes = this.headersKeepLine = older;
    this.keepsHeaders = !older || textRules === 'writer';
    this.addsBelowBoxes = this.countsMargins = textRules === 'writer';
    this.spacesColumns = textRules === 'writer';
    this.notesByColumn = older || this.spacesColumns;
    this.spacesAfterBreaks = older || this.spacesColumns;
    this.countsAcrossBreaks = !this.spacesColumns;
    this.breaksFloatingTables = compatibility.doNotBreakWrappedTables !== true;
    this.pageless = source.options.pageless !== undefined;
    this.keepsWordsOnPage = isOn(compatibility.useWord2013TrackBottomHyphenation) && !isOn(compatibility.allowHyphenationAtTrackBottom);
    this.textGoesOnBeside = isOn(compatibility.allowTextAfterFloatingTableBreak);
    this.environment = environmentOf(source);
    this.drawings = source.options.drawings;
  }

  // The lines of a paragraph in a column of its own, from an offset where a line begins.
  lines(text: LayoutParagraph, width: number, from: number, vertical?: Vertical): ParagraphLayout {
    let known = this.memory.lines.get(text);
    if (!known) this.memory.lines.set(text, (known = []));
    const found = known.find((entry) => entry.width === width && entry.vertical === vertical
      && (entry.from === from || (from > 0 && entry.from === 0 && entry.layout.lines[firstLine(entry.layout, from)]!.start === from)));
    if (found) return found.layout;
    const layout = layoutParagraph(text, { fonts: this.fonts, width, ...(from && { from }), ...(vertical && { vertical }) });
    if (known.length >= REMEMBERED) known.shift();
    known.push({ width, from, vertical, layout });
    return layout;
  }

  // The same where the room changes from line to line. `top` is where the first goes.
  linesAround(text: LayoutParagraph, width: number, from: number, top: number, region: LineRegion): ParagraphLayout {
    return layoutParagraph(text, { fonts: this.fonts, width, region, top, ...(from && { from }) });
  }

  paragraphWidths(text: LayoutParagraph): ContentWidth {
    let widths = this.memory.widths.get(text);
    if (!widths) this.memory.widths.set(text, (widths = contentWidth(text, this.fonts)));
    return widths;
  }

  // All of a text that stands on its own and is as high as it needs: a cell, a note, the text of a shape.
  cell(story: Story, width: number, facts: PageFacts, vertical?: Vertical, isCell = false): Flowed {
    const known = this.memory.cells.get(story);
    if (known?.width === width && known.vertical === vertical && known.isCell === isCell && !story.dynamic()) return known.flowed;
    const flowed = layCell({ context: this, facts, x: 0, y: 0, width, height: Infinity, spaceAbove: true, isCell, holdsFloats: true,
      ...(vertical && { vertical }) }, story);
    this.memory.cells.set(story, { width, vertical, isCell, flowed });
    return flowed;
  }

  table(format: TableFormat, available: number, facts: PageFacts): MeasuredTable {
    return done(this.measuring(format, available, facts));
  }

  // The same in steps of a row or so.
  *measuring(format: TableFormat, available: number, facts: PageFacts): Generator<void, MeasuredTable> {
    const known = this.memory.tables.get(format);
    if (known?.available === available) return known.measured;
    const measured = yield* measuring(this, format, available, facts);
    this.memory.tables.set(format, { available, measured });
    return measured;
  }

  // What a page says of itself to what is on it, where it does not matter which page it is.
  get anywhere(): PageFacts {
    const facts: PageFacts = {
      number: { value: 1, text: '1' }, pages: undefined, section: 1, sectionPages: undefined, notesByPage: false,
      ...(this.pageless && { endless: true }),
      noteNumber: (note) => this.source.numberOf(note), sizeOf: (embed, style, width, turn) => this.sizeOf(embed, style, width, facts, turn),
    };
    return facts;
  }

  sizeOf(embed: WordEmbed, style: TextStyle, width: number, facts: PageFacts, turn?: Turn): Extents | undefined {
    return sizeOfObject(this, embed, style, width, facts, turn);
  }

  // A text box that fits itself to its text is as high as that. `room`: how wide it may be where there are no pages. Asked
  // without a width, for how narrow a column can be, a drawing makes do with little.
  drawingSize({ drawing }: InlineDrawing, facts: PageFacts, room: number): Size {
    return shapeSize(this, drawing, facts, this.pageless ? (room > 0 ? room : SMALL) : Infinity);
  }

  // What stands between the text and the notes: a line, unless the document has something of its own there. Above endnotes
  // Word shows no more of that than the line, as high as one of the document's text in a paragraph like that one (word-continued-endnotes3.docx to 5,
  // and 20 documents asked of Word 2021), without the space above it since Word 2013.
  separator(type: 'footnote' | 'endnote', continued: boolean, width: number, facts: PageFacts): StoryFragment {
    const own = this.document.noteSeparators?.[type]?.[continued ? 'continued' : 'first'];
    const { settings } = this.document;
    const text = own && type === 'endnote' && settings.textRules !== 'writer'
      ? onlyLine(own, continued, this.spacesNotes, settings.endnotes?.position !== 'sectionEnd') : own;
    return this.cell(this.source.story(text ?? (continued ? CONTINUED : SEPARATOR)), width, facts).fragment;
  }

  // What a document says below notes that go on on the next page. Word writes an empty one into every file.
  notice(type: 'footnote' | 'endnote', width: number, facts: PageFacts): StoryFragment | undefined {
    const own = this.document.noteSeparators?.[type]?.notice;
    return own && plainText(own).trim() ? this.cell(this.source.story(own), width, facts).fragment : undefined;
  }
}

const lineOnly = (continued: boolean) => [embedded({ type: 'separator', ...(continued && { continued }) } as Separator)];
const separator = (continued: boolean): RichText => richText([paragraph(lineOnly(continued), { spaceBefore: 0, spaceAfter: 0, lineSpacing: { multiple: 1 } })]);
const SEPARATOR = separator(false), CONTINUED = separator(true);

// The paragraph carries its PDF tag across edits. The same source can serve as both rules
// or be reused in documents with different spacing and placement.
const rules = () => ({ older: new WeakMap<RichText, RichText>(), section: new WeakMap<RichText, RichText>(), end: new WeakMap<RichText, RichText>() });
const firstRules = rules(), continuedRules = rules();
function onlyLine(own: RichText, continued: boolean, addsAbove: boolean, atEnd: boolean): RichText {
  const variants = continued ? continuedRules : firstRules;
  const saved = addsAbove ? variants.older : atEnd ? variants.end : variants.section, known = saved.get(own);
  if (known) return known;
  const [first] = own.blocks;
  if (!isParagraph(first) || !first.content.some(({ embed }) => embed?.type === 'separator')) return own;
  // At the end of the document the rule takes one natural line even when its paragraph
  // asks for 55 points or double spacing (word-continued-endnotes5, word-watertight-endnotes2).
  const text = richText([{ ...first, content: lineOnly(continued), props: { ...first.props, ...(!addsAbove && { spaceBefore: 0 }),
    ...(atEnd && !addsAbove && { lineSpacing: { multiple: 1 } }) } }]);
  saved.set(own, text);
  return text;
}
