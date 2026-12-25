// Word's tables → tables whose cells all are there (§9.1): those that a merged one covers as covered cells. What the
// style of a table says is given to each cell, as text documents have no such styles.
import { equal } from '../../core/equal.ts';
import { writeBorders } from '../../core/odf/borders.ts';
import { keptElement } from '../../core/odf/codec.ts';
import { writeShading } from '../../core/odf/shading.ts';
import { round, toLength, toPercent } from '../../core/odf/values.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { Shading } from '../../core/text/properties.ts';
import { isEmpty, isParagraph, type RichText } from '../../core/text/text.ts';
import type { CellMargins, CellProps, Table, TableBorders, TableWidth } from '../model.ts';
import { resolveTable, type Place, type ResolvedCell, type ResolvedRow } from '../resolve/index.ts';
import { ALIGNS, DIRECTIONS, VERTICAL } from './read-table.ts';
import type { OdtTarget } from './write-context.ts';
import type { ParagraphExtras } from './write-styles.ts';

type CellWriter = (text: RichText, target: OdtTarget, place: Place) => XmlElement[];
type Attributes = Readonly<Record<string, string | undefined>>;

interface GridCell { readonly column: number; readonly span: number; readonly cell: ResolvedCell; readonly content: RichText; readonly margins: CellMargins | undefined; rows: number } // `rows`: 0 if it goes on from above

const points = (width: TableWidth | undefined, whole: number): number | undefined => (width === undefined || width === 'auto' ? undefined : typeof width === 'number' ? width || undefined : width.percent * whole || undefined);
const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

// What a table in a box of its own has to its left is the box's.
export interface WrittenTable { readonly element: XmlElement; readonly width: number; readonly indent: number }

export function writeTable(table: Table, target: OdtTarget, place: Place, write: CellWriter, extras: ParagraphExtras = {}, inBox = false): WrittenTable | undefined {
  const { out, book, shared, room } = target, resolved = resolveTable(shared.document, table, place), { props } = resolved, grid = gridOf(table, resolved.rows);
  const asked = points(props.width, room), columns = columnsOf(table, grid, room, asked), width = typeof props.width === 'number' && asked && Math.abs(asked - sum(columns)) < 1 ? asked : sum(columns);
  if (!table.rows.length || !columns.length) return undefined;
  const start = props.rtl ? 'right' : 'left', recent = Number(shared.document.settings.compatibility.compatibilityMode ?? 12) >= 15, first = resolved.rows[0]?.cells[0]?.props.margins?.start ?? 0;
  // Up to Word 2010 it is the text that begins at the indent, not the border, but in tables in cells. A table that floats is
  // where that says. A line at the start has its middle there, and in OpenDocument all of it is in the table.
  const align = props.align ?? resolved.rows[0]?.props.align ?? 'start', line = lineAtStart(resolved.rows[0]), kept = keptElement(props.extra, 'style:table-properties');
  const indent = round((inBox ? 0 : props.indent ?? 0) - (recent || shared.fromOdf || target.inCell ? 0 : first) - (props.indent === undefined && shared.fromOdf ? 0 : line / 2));
  const whole = typeof props.width === 'object' && align === 'start' && !indent && Math.abs(props.width.percent - 1) < 0.001, children: XmlElement[] = [...(kept?.children.filter((node): node is XmlElement => typeof node === 'object' && 'name' in node) ?? [])], breaks = breakBefore(table);
  const properties = xml('style:table-properties', {
    ...kept?.attributes, 'style:width': toLength(width), 'table:align': whole ? 'margins' : ALIGNS.write(align === 'start' && props.rtl ? 'end' : align), ...(!whole && !inBox && align === 'start' && indent && { [`fo:margin-${start}`]: toLength(indent) }),
    'style:rel-width': typeof props.width === 'object' && !whole ? toPercent(props.width.percent) : undefined, 'fo:background-color': writeShading(props.shading, out.rgb.bind(out), 'loext:background-complex-color', children), 'style:writing-mode': props.rtl ? 'rl-tb' : undefined,
    'fo:break-before': breaks && !extras.attributes ? 'page' : undefined, ...extras.paragraph,
  }, children);
  const own = keptElement(props.extra, 'table:table'), style = book.style('table', [properties], { ...extras.attributes });
  const rows = resolved.rows.map((row, r) => writeRow(row, grid, r, columns, { target, write, breaks, shading: props.shading })), headers = table.rows.findIndex((row) => !row.props.header), count = headers < 0 ? rows.length : headers;
  const element = xml('table:table', { ...own?.attributes, 'table:style-name': style }, props.title && xml('table:title', null, props.title), props.description && xml('table:desc', null, props.description),
    writeColumns(columns, target), count > 0 && xml('table:table-header-rows', null, rows.slice(0, count)), rows.slice(count));
  return { element, width: whole ? room : width, indent: align === 'start' ? indent : 0 };
}

const lineAtStart = (row: ResolvedRow | undefined): number => {
  const line = row?.cells[0]?.props.borders?.start;
  return line && line.style !== 'none' ? line.width : 0;
};

// ---- the grid ----

function gridOf(table: Table, rows: readonly ResolvedRow[]): readonly (readonly GridCell[])[] {
  let open = new Map<number, GridCell>();  // merged cells that may go on in the next row, by column
  return table.rows.map((row, r) => {
    const above = open;
    open = new Map();
    let column = row.props.columnsBefore ?? 0;
    return row.cells.map(({ props, content }, c) => {
      const span = Math.max(1, props.span ?? 1), from = props.merge === 'continue' ? above.get(column) : undefined, cell: GridCell = { column, span, cell: rows[r]!.cells[c]!, content, margins: props.margins, rows: from?.span === span ? 0 : 1 };
      const head = from?.span === span ? from : cell;
      if (head !== cell) head.rows++;
      if (props.merge) open.set(column, head);
      column += span;
      return cell;
    });
  });
}

// The widths that the columns had last, or if there are none, those that cells ask for.
function columnsOf(table: Table, grid: readonly (readonly GridCell[])[], room: number, whole: number | undefined): readonly number[] {
  const count = Math.max(0, ...grid.map((cells, r) => (cells.at(-1) ? cells.at(-1)!.column + cells.at(-1)!.span : 0) + (table.rows[r]!.props.columnsAfter ?? 0)));
  let widths = Array.from({ length: count }, (_, i) => table.columns[i] ?? 0);
  if (widths.some((width) => !(width > 0))) {
    const asked = Array.from({ length: count }, (_, i) => Math.max(0, ...grid.flatMap((cells) => cells.filter(({ column, span }) => column === i && span === 1).map(({ cell }) => points(cell.props.width, whole ?? room) ?? 0))));
    const open = asked.filter((width) => !width).length, rest = Math.max((whole ?? room) - sum(asked), open * 10);
    widths = asked.map((width) => width || rest / open);
  }
  const total = sum(widths);
  return whole && table.props.layout !== 'fixed' && total && Math.abs(total - whole) > 0.5 ? widths.map((width) => (width * whole) / total) : widths;
}

function writeColumns(widths: readonly number[], { book }: OdtTarget): XmlElement[] {
  const columns: { style: string | undefined; count: number }[] = [];
  for (const width of widths) {
    const style = book.style('table-column', [xml('style:table-column-properties', { 'style:column-width': toLength(round(width)) })]), last = columns.at(-1);
    if (last?.style === style) last!.count++;
    else columns.push({ style, count: 1 });
  }
  return columns.map(({ style, count }) => xml('table:table-column', { 'table:style-name': style, 'table:number-columns-repeated': count > 1 ? count : undefined }));
}

// A page break on the first paragraph is one before the table.
function breakBefore({ rows: [row] }: Table): boolean {
  const block = row?.cells[0]?.content.blocks[0];
  return isParagraph(block) && block.props.pageBreakBefore === true;
}
function withoutBreak({ blocks }: RichText): RichText {
  const [first, ...others] = blocks;
  if (!isParagraph(first)) return { blocks };
  const { pageBreakBefore: _, ...props } = first.props;
  return { blocks: [{ ...first, props }, ...others] };
}

// ---- rows and cells ----

interface RowContext { readonly target: OdtTarget; readonly write: CellWriter; readonly breaks: boolean; readonly shading: Shading | undefined } // `shading`: of the whole table

function writeRow({ props }: ResolvedRow, grid: readonly (readonly GridCell[])[], r: number, columns: readonly number[], { target, write, breaks, shading }: RowContext): XmlElement {
  const { height, cantSplit, hidden } = props, cells: XmlElement[] = [], covered = (count: number): XmlElement[] => (count > 0 ? [xml('table:covered-table-cell', count > 1 ? { 'table:number-columns-repeated': count } : null)] : []);
  const style = target.book.style('table-row', [height?.points || cantSplit !== undefined ? xml('style:table-row-properties', {
    [height?.rule === 'exactly' ? 'style:row-height' : 'style:min-row-height']: height?.points ? toLength(height.points) : undefined, 'fo:keep-together': cantSplit === undefined ? undefined : cantSplit ? 'always' : 'auto',
  }) : undefined]);
  let column = 0;
  const empty = (to: number): void => {
    for (; column < to; column++) cells.push(xml('table:table-cell', null, xml('text:p')));
  };
  for (const { column: at, span, cell, content, margins, rows } of grid[r]!) {
    empty(at);
    if (!rows) cells.push(...covered(span));
    else {
      const inner = { ...target, room: sum(columns.slice(at, at + span)) }, own = keptElement(cell.props.extra, 'table:table-cell')?.attributes;
      cells.push(xml('table:table-cell', { ...own, 'table:style-name': cellStyle(cell.props, shading, margins, target), 'table:number-columns-spanned': span > 1 || rows > 1 ? span : undefined, 'table:number-rows-spanned': span > 1 || rows > 1 ? rows : undefined },
        write(breaks && !r && !at ? withoutBreak(content) : content, inner, cell.place)), ...covered(span - 1));
    }
    column = at + span;
  }
  empty(columns.length);
  return xml('table:table-row', { 'table:style-name': style, 'table:visibility': hidden ? 'collapse' : undefined }, cells);
}

const lines = ({ top, bottom, start, end }: TableBorders): Parameters<typeof writeBorders>[0] => ({ ...(top && { top }), ...(bottom && { bottom }), ...(start && { left: start }), ...(end && { right: end }) });

function cellStyle({ borders = {}, margins = {}, shading, verticalAlign, direction, noWrap, extra }: CellProps, around: Shading | undefined, own: CellMargins | undefined, { out, book }: OdtTarget): string | undefined {
  const attributes: Record<string, string | undefined> = { ...keptElement(extra, 'style:table-cell-properties')?.attributes }, children: XmlElement[] = [], rgb = out.rgb.bind(out);
  writeBorders(lines(borders), attributes, rgb, (element) => children.push(element));
  for (const name in attributes) if (name.startsWith('fo:padding')) delete attributes[name]; // the room inside is the cell's
  const side = (key: keyof CellMargins): string | undefined => (margins[key] || own?.[key] !== undefined ? toLength(margins[key] ?? 0) : undefined), sides: Attributes = { top: side('top'), right: side('end'), bottom: side('bottom'), left: side('start') }, [one, ...others] = Object.values(sides);
  if (one !== undefined && others.every((other) => other === one)) attributes['fo:padding'] = one;
  else for (const [name, value] of Object.entries(sides)) if (value !== undefined) attributes[`fo:padding-${name}`] = value;
  if (!equal(shading, around)) attributes['fo:background-color'] = writeShading(shading, rgb, 'loext:background-complex-color', children);
  if (verticalAlign && verticalAlign !== 'top') attributes['style:vertical-align'] = VERTICAL.write(verticalAlign === 'justify' ? 'center' : verticalAlign);
  if (direction) attributes[direction === 'up' ? 'loext:writing-mode' : 'style:writing-mode'] = DIRECTIONS.write(direction);
  if (noWrap) attributes['fo:wrap-option'] = 'no-wrap';
  const element = xml('style:table-cell-properties', attributes, children);
  return isEmpty(element.attributes) && !element.children.length ? undefined : book.style('table-cell', [element]);
}
