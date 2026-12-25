// What new slides are made of, as plain data, for `createPresentation` and for `insertSlides` of slides/edit:
//
//   createPresentation({
//     slides: [
//       { layout: 'Title Slide', title: 'The Bench', content: 'Seats for places where people wait' },
//       { title: 'Why now', content: bullets(['Stations are being rebuilt', 'Nobody likes the seats there']), notes: 'Ask who came by train.' },
//       { title: 'Sales', content: [chart('column', rows), picture(photo)] },
//       { title: 'How it is made', content: [shape('roundRect', { x: 60, y: 200, width: 200, height: 80 }, { text: 'Bend' })] },
//     ],
//   });
//
// What has a frame lies there. All else goes into the places that the layout has, one after the other, and looks as the
// design wants it. Everything is in points, and a slide is 960 wide and 540 high unless told otherwise.
import { sourceFromCells, type SourceCell } from '../core/chart/cells.ts';
import { formulaOf } from '../core/chart/areas.ts';
import type { ChartKind } from '../core/chart/create.ts';
import { newChart } from '../core/chart/edit/data.ts';
import type { Chart, DataValue, LabelLook } from '../core/chart/model.ts';
import type { Color } from '../core/color.ts';
import type { Media } from '../core/document/document.ts';
import { newNumber } from '../core/drawing/edit/ids.ts';
import type { NewDrawing } from '../core/drawing/edit/insert.ts';
import { wholeUnits } from '../core/drawing/edit/transform.ts';
import type { ChartFrame, DrawingTable, DrawingTableCell, Fill, Frame, Picture, TableFrame, TextBody } from '../core/drawing/model.ts';
import { builtInTableStyles, DEFAULT_TABLE_STYLE } from '../core/drawing/paint/table-styles.ts';
import { largest } from '../core/chart/scale.ts';
import { paragraph, run, textOf, type Blocks, type Content } from '../core/text/content.ts';
import type { Bullet, CharacterProps, FontNames, Hyperlink, ParagraphProps } from '../core/text/properties.ts';
import { isParagraph, type Inline, type Paragraph, type RichText } from '../core/text/text.ts';
import type { NewAnimation } from './edit/animations.ts';
import type { Slide } from './model.ts';

export interface NewSlide extends Partial<Omit<Slide, 'id' | 'layout' | 'shapes' | 'background' | 'notes'>> {
  readonly layout?: string;                // by its name: 'Two Content'. Default: the one with as many places as there is content
  readonly title?: Blocks;
  readonly content?: SlideContent | readonly SlideContent[]; // of several places, or things that lie anywhere. A list of paragraphs is one text
  readonly background?: NewBackground;
  readonly notes?: Blocks;
  readonly section?: string;               // one of this name begins here
}
export type SlideContent = Blocks | NewDrawing | PictureOf | Animated;
export type NewBackground = Media | Fill | Color | string; // a picture that covers all of it; or a color, also as 'F4EFE6'

// ---- text ----

// Paragraphs with the marks of the design, if it has some for its texts, or else with dots. Text without is just text.
export const bullets = (items: readonly Content[], level = 0): Paragraph[] => items.map((item) => listed(item, level, DOT, 22.5));
export const numbers = (items: readonly Content[], { level = 0, start, scheme = 'arabicPeriod' }: { readonly level?: number; readonly start?: number; readonly scheme?: string } = {}): Paragraph[] =>
  items.map((item) => listed(item, level, { type: 'number', scheme, ...(start !== undefined && { start }) }, 27));

export const DOT: Bullet = { type: 'character', text: '•', font: 'Arial' };
export const isDot = ({ bullet }: ParagraphProps): boolean => bullet?.type === 'character' && bullet.text === DOT.text && bullet.font === DOT.font;
const listed = (item: Content, level: number, bullet: Bullet, room: number): Paragraph =>
  paragraph(item, { ...(level && { level }), bullet, indentStart: level * 36 + room, indentFirst: -room });

// One font for all scripts.
export const font = (name: string): FontNames => ({ latin: name, eastAsian: name, complex: name });

// To an address, or to a slide by its `name`: '#prices'. Or { action: 'nextslide' }.
export const link = (content: Content, to: string | Hyperlink): Inline[] => run(content, { link: linkTo(to) });
export const linkTo = (to: string | Hyperlink): Hyperlink => (typeof to !== 'string' ? to : to.startsWith('#') ? { anchor: to.slice(1) } : { url: to });

export const solidFill = (color: Color | string): Fill => ({ type: 'solid', color: typeof color === 'string' ? { rgb: color.replace('#', '').toUpperCase() } : color });

// ---- pictures ----

export interface PictureOptions extends Partial<Omit<Picture, 'id' | 'type' | 'frame' | 'media'>> {
  readonly frame?: Pick<Frame, 'x' | 'y'> & Partial<Frame>; // with only a width or a height it is in proportion
  readonly crop?: boolean;                 // what does not fit is cut off. Otherwise all of the picture is in the middle of the frame
  readonly plays?: Media;                  // a film or a sound that the picture is there for: a click on it plays it, or `animate` with EFFECTS.media.play
}
export interface PictureOf extends PictureOptions {
  readonly type: 'picture';
  readonly file: Media | string;
}

// From a file, `pictureFrom(bytes)`, or one of the presentation's `media` by its id there.
export const picture = (file: Media | string, options: PictureOptions = {}): PictureOf => ({ type: 'picture', file, ...options });

// ---- charts ----

export interface ChartOptions extends Partial<Omit<ChartFrame, 'id' | 'type' | 'chart'>> {
  readonly title?: string;
  readonly byRow?: boolean;                // each row is a series. Default: whichever makes fewer of them
  readonly number?: string;                // the format of the values: '#,##0'
  readonly labels?: boolean | LabelLook;   // the values written at them, or what else is to be: { showCategory: true, showPercent: true }
  readonly change?: (chart: Chart) => Chart; // for what else is to be different
}

// With names in the first row and column, which are series and categories. The chart has these cells to edit in PowerPoint.
export function chart(kind: ChartKind, rows: readonly (readonly DataValue[])[], { title, byRow, number, labels = false, change = (made) => made, ...frame }: ChartOptions = {}): Omit<ChartFrame, 'id'> {
  const cells = rows.map((row) => row.map((value): SourceCell => ({ value, ...(number !== undefined && typeof value === 'number' && { format: number }) })));
  const formula = (row: number, column: number, bottom: number, right: number): string => formulaOf({ sheet: 'Sheet1', row, column, rows: bottom - row + 1, columns: right - column + 1 });
  const source = sourceFromCells(cells, { kind, formula, ...(byRow !== undefined && { byRow }) });
  if (!source.series.length) throw new RangeError('There is nothing in these rows for a chart');
  const made = newChart(kind, source, { onSlide: true, ...(title !== undefined && { title }) }), shown = labels && { ...NO_LABELS, ...(labels === true ? { showValue: true } : labels) };
  return { type: 'chart', name: 'Chart', ...frame, chart: change(shown ? { ...made, series: made.series.map((series) => ({ ...series, labels: { ...series.labels, ...shown } })) } : made) };
}

const NO_LABELS: LabelLook = { showValue: false, showCategory: false, showSeries: false, showPercent: false, showSize: false, showLegendKey: false };

// ---- tables ----

export interface TableOptions extends Partial<Omit<DrawingTable, 'columns' | 'rows'>>, Partial<Pick<TableFrame, 'name' | 'description' | 'title'>> {
  readonly frame?: Pick<Frame, 'x' | 'y'> & Partial<Frame>;
  readonly columns?: readonly (number | { readonly width: number; readonly align?: ParagraphProps['align'] })[]; // absent: they share the room
  readonly headerRows?: 0 | 1;             // with the look that the style has for it
  readonly style?: string;                 // by its name or id: 'Light Style 2 - Accent 3'. Default 'Medium Style 2 - Accent 1'
  readonly character?: CharacterProps;     // of all the text, but for what says something else: { size: 14 }
  readonly rowHeight?: number;             // at least. Default: what a line of text needs
  readonly anchor?: TextBody['anchor'];    // where the text is in cells that are higher
}

export interface NewCell extends Omit<DrawingTableCell, 'text' | 'columnSpan' | 'merged'> {
  readonly content: Blocks;
  readonly span?: number;                  // columns: what comes next in the row is after them
}
// `rowSpan` takes rows as well: those below have to leave a gap for it, with null.
export const cell = (content: Blocks = '', props: Omit<NewCell, 'content'> = {}): NewCell => ({ content, ...props });
const isCell = (content: Blocks | NewCell): content is NewCell => typeof content === 'object' && 'content' in content && !('type' in content);

const SIZE = 18, INSETS = { top: 3.6, bottom: 3.6 };

export function table(rows: readonly (readonly (Blocks | NewCell | null)[])[], options: TableOptions = {}): Omit<TableFrame, 'id'> {
  const { frame, columns, headerRows = 0, style, character = {}, rowHeight, anchor, name = 'Table', description, title, parts, ...more } = options;
  const made = rows.map((row) => row.flatMap((content): (NewCell | null)[] => (content === null ? [null] : [isCell(content) ? content : cell(content), ...Array.from({ length: (isCell(content) ? content.span ?? 1 : 1) - 1 }, () => null)])));
  const count = Math.max(columns?.length ?? 1, largest(made.map((row) => row.length))), width = frame?.width ?? (columns ? undefined : ROOM);
  const own = Array.from({ length: count }, (_, i) => { const column = columns?.[i]; return typeof column === 'object' ? column.width : column ?? 100; }), total = own.reduce((sum, one) => sum + one, 0);
  const widths = own.map((one) => wholeUnits(width === undefined ? one : (one * width) / total)), alignOf = (i: number) => { const column = columns?.[i]; return typeof column === 'object' ? column.align : undefined; };
  const height = Math.max(rowHeight ?? 0, (character.size ?? SIZE) * 1.2 + INSETS.top + INSETS.bottom, (frame?.height ?? 0) / Math.max(1, rows.length));
  const covered = coveredBy(made);
  return {
    type: 'table', name, locks: ['group'], ...(description !== undefined && { description }), ...(title !== undefined && { title }),
    ...(frame && { frame: { ...frame, width: widths.reduce((sum, one) => sum + one, 0), height: height * rows.length } }),
    table: {
      style: styleNamed(style), parts: { ...(headerRows && { firstRow: true }), bandedRows: true, ...parts },
      columns: widths.map((one) => ({ id: newNumber(), width: one })),
      rows: made.map((row, index) => ({
        id: newNumber(), height,
        cells: widths.map((_, column): DrawingTableCell => {
          const merged = covered.get(`${index},${column}`), { content = '', span = 1, ...props }: Partial<NewCell> = row[column] ?? {};
          const body = (anchor || props.body) && { ...(anchor && { anchor }), ...props.body };
          return { text: styled(textOf(merged ? '' : content), alignOf(column), character), ...(merged ? { merged } : { ...props, ...(body && { body }), ...(span > 1 && { columnSpan: span }) }) };
        }),
      })),
      ...more,
    },
  };
}
const ROOM = 828; // within the margins of the slide. A place on the layout has its own

// The places that cells reach over, and from which side.
function coveredBy(rows: readonly (readonly (NewCell | null)[])[]): ReadonlyMap<string, NonNullable<DrawingTableCell['merged']>> {
  const covered = new Map<string, NonNullable<DrawingTableCell['merged']>>();
  for (const [row, cells] of rows.entries()) for (const [column, one] of cells.entries()) {
    const { span = 1, rowSpan = 1 } = one ?? {};
    for (let y = 0; y < rowSpan; y++) for (let x = 0; x < span; x++) if (x || y) covered.set(`${row + y},${column + x}`, x && y ? 'both' : x ? 'across' : 'down');
  }
  return covered;
}

function styleNamed(style = DEFAULT_TABLE_STYLE): string {
  if (style.startsWith('{')) return style;
  const found = [...builtInTableStyles()].find(([, { name }]) => name === style);
  if (!found) throw new RangeError(`PowerPoint has no table style '${style}'`);
  return found[0];
}

const styled = ({ blocks }: RichText, align: ParagraphProps['align'], character: CharacterProps): RichText => ({
  blocks: blocks.map((block) => (!isParagraph(block) ? block : {
    ...block, props: { ...(align && { align }), ...block.props }, content: block.content.map((inline) => ({ ...inline, props: { ...character, ...inline.props } })),
    ...(!block.content.length && Object.keys(character).length && { mark: character }),
  })),
});

// ---- animations ----

export interface Animated {
  readonly content: SlideContent;
  readonly animations: readonly NewAnimation[];
}

// Content that comes, goes or moves in the show: animate(bullets(['One', 'Two']), { effect: EFFECTS.entrance.fade, pieces: { by: 'paragraph' } }).
// The effects are in slides/edit/effects. They play in the order of the content.
export const animate = (content: SlideContent, ...animations: readonly NewAnimation[]): Animated => ({ content, animations });
