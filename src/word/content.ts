// What new documents are made of: paragraphs, tables, pictures, notes and fields as plain data, for `createDocument`.
//
//   createDocument([
//     heading(1, 'Results'),
//     paragraph(['Sales rose by ', run('9%', { bold: true }), footnote('Without the shops closed in March.'), '.']),
//     table([['Shop', 'Sales'], ['Harbor Street', '1,204']], { headerRows: 1 }),
//   ]);
//
// Content goes into paragraphs, and blocks into whatever holds paragraphs: a document, a cell, a note, a header. Styles are
// named by the ids they have in Word's own files, and need not be given: see BUILT_IN_STYLES.
import type { Media } from '../core/document/document.ts';
import { equal } from '../core/equal.ts';
import type { Picture } from '../core/drawing/model.ts';
import { newNumber } from '../core/drawing/edit/ids.ts';
import { sizeOf } from '../core/drawing/edit/media.ts';
import type { CharacterProps, FontNames, Hyperlink, ParagraphProps } from '../core/text/properties.ts';
import { embedded, isParagraph, LINE_BREAK, paragraph as plainParagraph, run as plainRun, type Block, type Inline, type Paragraph, type RichText } from '../core/text/text.ts';
import type {
  Anchor, CellProps, ControlEnd, ControlStart, ControlSymbol, Note, RowProps, SectionProps, Table, TableCell, TableProps, TableRow, WordEmbed,
} from './model.ts';

// Text and objects of a line. A new line in a string is a line break.
export type Content = string | Inline | readonly Content[];
// Paragraphs and tables. A string is a paragraph, or several if it has several lines.
export type Blocks = string | Block | RichText | readonly Blocks[];

// ---- paragraphs ----

export const paragraph = (content: Content = '', props: ParagraphProps = {}): Paragraph => plainParagraph(joined(inlinesOf(content)), props);
export const heading = (level: number, content: Content, props: ParagraphProps = {}): Paragraph => paragraph(content, { style: `Heading${level}`, ...props });

// Every list of numbers counts from its beginning, unless one before it had the same name.
export const bullets = (items: readonly Content[], level = 0): Paragraph[] => items.map((item) => listed(item, 'bullets', level));
export const numbers = (items: readonly Content[], { name = newNumber(), level = 0 }: { readonly name?: string; readonly level?: number } = {}): Paragraph[] =>
  items.map((item) => listed(item, `numbers-${name}`, level));
const listed = (item: Content, id: string, level: number): Paragraph => paragraph(item, { style: 'ListParagraph', list: { id, level } });

// The blocks as a section of their own: with their own paper, margins and columns. What follows them is in the next one.
export function section(content: Blocks, props: SectionProps): Block[] {
  const blocks = textOf(content).blocks, last = blocks.at(-1);
  return isParagraph(last) ? [...blocks.slice(0, -1), { ...last, props: { ...last.props, section: props } }] : [...blocks, paragraph('', { section: props })];
}

// Text that looks the same is one run, as everywhere.
function joined(inlines: readonly Inline[]): Inline[] {
  const result: Inline[] = [];
  for (const inline of inlines) {
    const last = result.at(-1);
    if (last?.text !== undefined && inline.text !== undefined && equal(last.props, inline.props)) result[result.length - 1] = { ...last, text: last.text + inline.text };
    else result.push(inline);
  }
  return result;
}

export function inlinesOf(content: Content): Inline[] {
  if (typeof content === 'string') return content ? [plainRun(content.replaceAll('\n', LINE_BREAK))] : [];
  return 'props' in content ? [content] : content.flatMap(inlinesOf);
}
export function blocksOf(content: Blocks): readonly Block[] {
  if (typeof content === 'string') return content.split('\n').map((line) => paragraph(line));
  return 'blocks' in content ? content.blocks : 'type' in content ? [content] : content.flatMap(blocksOf);
}
// As a text of its own, which has to end with a paragraph, or with the ends of controls after one. What is one is taken as it is.
export function textOf(content: Blocks): RichText {
  if (typeof content === 'object' && 'blocks' in content) return content;
  const blocks = blocksOf(content);
  return { blocks: isParagraph(blocks.findLast(({ type }) => type !== 'controlEnd')) ? blocks : [...blocks, paragraph()] };
}

// ---- in the line ----

const object = (embed: WordEmbed, props?: CharacterProps): Inline => embedded(embed, props);

// Text that looks like this, but for what parts of it say themselves.
export const run = (content: Content, props: CharacterProps): Inline[] => inlinesOf(content).map((inline) => ({ ...inline, props: { ...props, ...inline.props } }));

// One font for all scripts.
export const font = (name: string): FontNames => ({ latin: name, other: name, eastAsian: name, complex: name });

// To an address, or to a bookmark: '#name'.
export const link = (content: Content, to: string | Hyperlink): Inline[] => {
  const target: Hyperlink = typeof to !== 'string' ? to : to.startsWith('#') ? { anchor: to.slice(1) } : { url: to };
  return run(content, { style: 'Hyperlink', link: target });
};

export const bookmark = (name: string, content: Content): Inline[] =>
  [object({ type: 'bookmarkStart', id: name, name }), ...inlinesOf(content), object({ type: 'bookmarkEnd', id: name })];

// 'PAGE', 'REF name', 'DATE \@ "d MMMM yyyy"', with what it says until it is computed. Page numbers are by whoever shows the
// document, the others by `updateFields`.
export const field = (instruction: string, result: Content = '', props: CharacterProps = {}): Inline[] =>
  [object({ type: 'fieldStart', instruction }, props), ...run(result, props), object({ type: 'fieldEnd' }, props)];

// What `mailMerge` fills in from this column. `format` is for numbers, '#,##0.00', or for dates, 'd MMMM yyyy'; what is
// before and after it is only there with it.
export function mergeField(column: string, { format, before, after, props }: { readonly format?: string; readonly before?: string; readonly after?: string; readonly props?: CharacterProps } = {}): Inline[] {
  const switches = [format !== undefined && `${/[#0]/.test(format) ? '\\#' : '\\@'} ${quoted(format)}`, before !== undefined && `\\b ${quoted(before)}`, after !== undefined && `\\f ${quoted(after)}`].filter(Boolean);
  return field(['MERGEFIELD', word(column), ...switches].join(' '), `\u00ab${column}\u00bb`, props);
}

// As an argument in the code of a field.
const quoted = (text: string): string => `"${text.replace(/["\\]/g, '\\$&')}"`;
const word = (text: string): string => (/^\w+$/.test(text) ? text : quoted(text));

export const footnote = (content: Blocks): Inline => note('footnote', content);
export const endnote = (content: Blocks): Inline => note('endnote', content);

const NOTE_STYLES = { footnote: ['FootnoteText', 'FootnoteReference'], endnote: ['EndnoteText', 'EndnoteReference'] } as const;
function note(type: Note['type'], content: Blocks): Inline {
  const [style, reference] = NOTE_STYLES[type], [first, ...others] = textOf(content).blocks.map((block) => (isParagraph(block) ? { ...block, props: { style, ...block.props } } : block));
  const number = object({ type: 'noteMark' }, { style: reference });
  const blocks = isParagraph(first) ? [paragraph([number, ' ', ...first.content], first.props), ...others] : [paragraph(number, { style }), first!, ...others];
  return object({ type, content: { blocks } }, { style: reference });
}

// ---- pictures ----

export interface PictureOptions {
  readonly width: number;
  readonly height: number;
  readonly description?: string;           // for those who do not see it
  readonly anchor?: Anchor;                // absent: it stands in the line like a letter
  readonly margin?: number;                // kept free around one with an anchor
}

// One of the document's `media`, by its id there. `pictureSize` says how large it should be.
export function picture(media: string, { width, height, description, anchor, margin = 9 }: PictureOptions): Inline {
  const drawing: Picture = { type: 'picture', id: newNumber(), name: media, frame: { x: 0, y: 0, width, height }, locks: ['aspect'], image: { type: 'image', media }, ...(description !== undefined && { description }) };
  return object({ type: 'drawing', drawing, ...(anchor && { anchor, margin: { top: 0, right: margin, bottom: 0, left: margin } }) });
}

// The size a picture is meant to have, or in proportion that with this width or height; with both, as much as fits.
export function pictureSize(media: Media, { width, height }: { readonly width?: number; readonly height?: number } = {}): { readonly width: number; readonly height: number } {
  const own = sizeOf(media);
  if (!own) throw new RangeError('This is no picture whose size is known');
  const scale = width === undefined && height === undefined ? 1 : Math.min((width ?? Infinity) / own.width, (height ?? Infinity) / own.height);
  return { width: own.width * scale, height: own.height * scale };
}

// ---- captions and contents ----

// 'Figure 1: …', counted by its label. `name` makes a bookmark of 'Figure 1', to refer to it with field('REF name').
export function caption(label: string, content: Content, name?: string): Paragraph {
  const number = [`${label} `, field(`SEQ ${/\s/.test(label) ? `"${label}"` : label} \\* ARABIC`, '1')];
  return paragraph([name === undefined ? number : bookmark(name, number), ': ', content], { style: 'Caption' });
}

// A table of contents from the headings, to be filled in by `updateFields`, or by Word when it opens the document.
export function contents({ title = 'Contents', levels = 3 }: { readonly title?: string; readonly levels?: number } = {}): Block[] {
  return inGallery('Table of Contents', [...(title ? [paragraph(title, { style: 'TOCHeading' })] : []), paragraph(unfinished(`TOC \\o "1-${levels}" \\h \\z \\u`, 'Update this field to see the contents.'))]);
}

// Word brings a field that is `dirty` up to date by itself when it opens the document.
const unfinished = (instruction: string, result: string): Inline[] => [object({ type: 'fieldStart', instruction, dirty: true }), ...inlinesOf(result), object({ type: 'fieldEnd' })];

// Blocks that Word offers to update, by the name of the gallery it has them in.
const around = (control: Partial<ControlStart>, blocks: readonly Block[]): Block[] =>
  [{ type: 'controlStart', block: true, kind: 'gallery', ...control } as ControlStart as Block, ...blocks, { type: 'controlEnd', block: true } as ControlEnd as Block];
export const inGallery = (name: string, blocks: readonly Block[]): Block[] => around({ extra: `<w:docPartObj><w:docPartGallery w:val="${name}"/><w:docPartUnique/></w:docPartObj>` }, blocks);

// ---- sources ----

export interface Cited {
  readonly tag: string;                    // of the source, in the document's `bibliography`
  readonly pages?: string;
  readonly volume?: string;
  readonly before?: string;                // 'see'
  readonly after?: string;
}

// '(Kramer & Chen, 2006, p. 5; John, 1995)', or whatever the style of the document's `bibliography` makes of it. This and the
// list of the sources are filled in by `updateFields`, or by Word.
export function citation(...sources: readonly (string | Cited)[]): Inline[] {
  const all = sources.map((source) => (typeof source === 'string' ? { tag: source } : source));
  const instruction = all.map(({ tag, pages, volume, before, after }, i) =>
    [i ? '\\m' : 'CITATION', word(tag), ...[['p', pages], ['v', volume], ['f', before], ['s', after]].flatMap(([letter, text]) => (text === undefined ? [] : [`\\${letter} ${word(text)}`]))].join(' ')).join(' ');
  return control('citation', {}, unfinished(instruction, `[${all.map(({ tag }) => tag).join(', ')}]`));
}

export const bibliography = ({ title = 'References' }: { readonly title?: string } = {}): Block[] =>
  inGallery('Bibliographies', [...(title ? [heading(1, title)] : []), ...around({ kind: 'bibliography' }, [paragraph(unfinished('BIBLIOGRAPHY', 'Update this field to see the sources.'))])]);

// ---- tables ----

export interface TableOptions extends TableProps {
  // Absent: they share all the room there is. The alignment is for paragraphs that have none.
  readonly columns?: readonly (number | { readonly width: number; readonly align?: ParagraphProps['align'] })[];
  readonly headerRows?: number;            // repeated on every page, and with the look that the style has for them
}

// Rows of cells: what is in them, or `cell` for one with properties, and `row` for a row with some.
export function table(rows: readonly (readonly (Blocks | TableCell)[] | TableRow)[], { columns, headerRows = 0, look, ...props }: TableOptions = {}): Table {
  const made = rows.map((cells) => ('cells' in cells ? cells : row(cells)));
  const count = Math.max(columns?.length ?? 1, ...made.map(({ cells }) => cells.reduce((sum, { props: { span = 1 } }) => sum + span, 0)));
  const widths = Array.from({ length: count }, (_, i) => { const column = columns?.[i]; return typeof column === 'object' ? column.width : column ?? ROOM / count; });
  return {
    type: 'table', block: true, columns: widths,
    props: { style: 'TableGrid', width: columns ? 'auto' : { percent: 1 }, look: { ...LOOK, firstRow: headerRows > 0, ...look }, ...props },
    rows: made.map((row, index) => {
      let at = 0;
      const cells = row.cells.map(({ props, content }): TableCell => {
        const { span = 1 } = props, column = columns?.[at], align = typeof column === 'object' ? column.align : undefined;
        const width = columns ? widths.slice(at, at + span).reduce((sum, width) => sum + width, 0) : { percent: span / count };
        at += span;
        return { props: { width, ...props }, content: align ? { blocks: content.blocks.map((block) => (isParagraph(block) ? { ...block, props: { align, ...block.props } } : block)) } : content };
      });
      return { props: { ...(index < headerRows && { header: true }), ...row.props }, cells };
    }),
  };
}
const ROOM = 468; // on a letter page. Only a proposal: the widths of the cells are in percent then
const LOOK: TableProps['look'] = { firstRow: false, lastRow: false, firstColumn: false, lastColumn: false, bandedRows: true, bandedColumns: false };

export const row = (cells: readonly (Blocks | TableCell)[], props: RowProps = {}): TableRow => ({ props, cells: cells.map((content) => (isCell(content) ? content : cell(content))) });
export const cell = (content: Blocks = '', props: CellProps = {}): TableCell => ({ props, content: textOf(content) });
const isCell = (content: Blocks | TableCell): content is TableCell => typeof content === 'object' && 'content' in content && !('type' in content);

// ---- forms ----

export const CHECKED: ControlSymbol = { text: '\u2612', font: 'MS Gothic' }, UNCHECKED: ControlSymbol = { text: '\u2610', font: 'MS Gothic' };
const PROMPTS: Readonly<Partial<Record<ControlStart['kind'], string>>> = {
  dropdown: 'Choose an item.', comboBox: 'Choose an item.', date: 'Click or tap to enter a date.',
};
export const promptOf = (kind: ControlStart['kind']): string => PROMPTS[kind] ?? 'Click or tap here to enter text.';
export const symbolProps = ({ font }: ControlSymbol): CharacterProps => (font ? { font: { latin: font, other: font, eastAsian: font, hint: 'eastAsian' } } : {});

// A place to fill in, a content control. Without content it shows a prompt that goes when something is entered.
export function control(kind: ControlStart['kind'], props: Partial<Omit<ControlStart, 'type' | 'kind'>> = {}, content?: Content): Inline[] {
  const between = (start: ControlStart, inner: Inline[]): Inline[] => [object(start), ...inner, object({ type: 'controlEnd' })];
  if (kind === 'checkbox') {
    const { checked = false, symbols = { checked: CHECKED, unchecked: UNCHECKED } } = props, symbol = checked ? symbols.checked : symbols.unchecked;
    return between({ type: 'controlStart', kind, ...props, checked, symbols }, run(symbol.text, symbolProps(symbol)));
  }
  return content === undefined ? between({ type: 'controlStart', kind, placeholder: true, ...props }, run(promptOf(kind), { style: 'PlaceholderText' })) : between({ type: 'controlStart', kind, ...props }, inlinesOf(content));
}
