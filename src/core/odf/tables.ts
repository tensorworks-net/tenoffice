// Tables on slides: <table:table> in a frame (§9), whose cells have the graphic properties of shapes and the borders of
// paragraphs ↔ `DrawingTable`.
import type { CellBorders, DrawingTable, DrawingTableCell, DrawingTableRow, Frame, Line, TableFrame } from '../drawing/model.ts';
import { cellText } from '../drawing/paint/table.ts';
import { entryOf } from '../entries.ts';
import { equal } from '../equal.ts';
import { maxOf } from '../lists.ts';
import { elements, isElement, xml, type XmlElement } from '../package/xml.ts';
import type { CharacterProps } from '../text/properties.ts';
import { isParagraph, type RichText } from '../text/text.ts';
import { writeBorders } from './borders.ts';
import { shownCells } from './cell-look.ts';
import type { OdfInput, OdfTarget } from './context.ts';
import { fillOf, INSETS, readBody, withInsets, withoutUsual, writeBody } from './look.ts';
import { bordersOf, graphicOfCell, linesOf, partAt, partText, some, templateName } from './table-styles.ts';
import { writeFill } from './fills.ts';
import type { OdfStyle } from './styles.ts';
import { defined, integer, length, round, toBoolean, toLength } from './values.ts';

// ---- reading ----

const MOST_COLUMNS = 1000, MOST_ROWS = 10_000;
function* inside(parent: XmlElement, wanted: 'table:table-column' | 'table:table-row'): Generator<XmlElement> {
  for (const element of elements(parent)) {
    if (element.name === wanted) yield element;
    else if (element.name.startsWith(`${wanted}s`) || element.name.startsWith(`${wanted}-group`) || element.name === wanted.replace('table-', 'table-header-').concat('s')) yield* inside(element, wanted);
  }
}

export function readDrawingTable(element: XmlElement, frame: Frame, input: OdfInput): DrawingTable {
  const { styles } = input, columns: { readonly width: number | undefined; readonly cell: string | undefined }[] = [];
  for (const { attributes } of inside(element, 'table:table-column')) {
    const width = length(styles.attributes(styles.find('table-column', attributes['table:style-name']), 'style:table-column-properties')['style:column-width']);
    for (let i = Math.min(integer(attributes['table:number-columns-repeated']) ?? 1, MOST_COLUMNS - columns.length); i > 0; i--) columns.push({ width, cell: attributes['table:default-cell-style-name'] });
  }
  const found: { readonly height: number; readonly cells: readonly CellReader[] }[] = [];
  for (const row of inside(element, 'table:table-row')) {
    const { attributes } = row, look = styles.attributes(styles.find('table-row', attributes['table:style-name']), 'style:table-row-properties');
    const cells: CellReader[] = [];
    for (const cell of elements(row)) {
      const covered = cell.name === 'table:covered-table-cell';
      if (!covered && cell.name !== 'table:table-cell') continue;
      const name = cell.attributes['table:style-name'] ?? attributes['table:default-cell-style-name'] ?? columns[cells.length]?.cell;
      const read = cellReader(cell, styles.find('table-cell', name), covered, input);
      for (let i = Math.min(integer(cell.attributes['table:number-columns-repeated']) ?? 1, MOST_COLUMNS - cells.length); i > 0; i--) cells.push(read);
    }
    const height = length(look['style:row-height'] ?? look['style:min-row-height']) ?? 0;
    for (let i = Math.min(integer(attributes['table:number-rows-repeated']) ?? 1, MOST_ROWS - found.length); i > 0; i--) found.push({ height, cells });
  }
  const count = maxOf(found.map(({ cells }) => cells.length), Math.max(columns.length, 1)), known = columns.reduce((sum, { width }) => sum + (width ?? 0), 0), open = count - columns.filter(({ width }) => width !== undefined).length;
  const share = open ? Math.max(0, frame.width - known) / open : 0, { attributes } = element;
  const flag = (name: string): true | undefined => (attributes[`table:use-${name}-styles`] === 'true' ? true : undefined);
  const parts = defined<NonNullable<DrawingTable['parts']>>({
    firstRow: flag('first-row'), lastRow: flag('last-row'), firstColumn: flag('first-column'), lastColumn: flag('last-column'), bandedRows: flag('banding-rows'), bandedColumns: flag('banding-columns'),
  });
  // Cells of a table without a style of its own look like shapes.
  const template = styles.named('table:table-template', attributes['table:template-name']), usual = styles.find('graphic', 'standard');
  const base = (row: number, column: number): CellBase => (template ? { style: partAt(template, parts, [row, found.length], [column, count], styles), isPart: true } : { style: usual, isPart: false });
  const rows = found.map(({ height, cells }, row): DrawingTableRow => ({ id: `r${row + 1}`, height, cells: cells.map((read, column) => read(base(row, column))) }));
  const writing = styles.attributes(styles.find('table', attributes['table:style-name']), 'style:table-properties')['style:writing-mode'];
  const style = template && templateName({ style: attributes['table:template-name']!, parts });
  return {
    ...(style && { style }), ...(Object.keys(parts).length && { parts }), ...(writing?.startsWith('rl') && { rtl: true }),
    columns: Array.from({ length: count }, (_, i) => ({ id: `c${i + 1}`, width: round(columns[i]?.width ?? share) })), rows: shareBorders(cover(rows)),
  };
}

interface CellBase {
  readonly style: OdfStyle | undefined;
  readonly isPart: boolean;                // of the table's style, so that its fill, its lines and most of its text come from there
}
type CellReader = (base: CellBase) => DrawingTableCell;

// The same cell can be in many places, of which few have another base.
function cellReader(cell: XmlElement, style: OdfStyle | undefined, covered: boolean, input: OdfInput): CellReader {
  const known = new Map<OdfStyle | undefined, DrawingTableCell>();
  return (base) => {
    let read = known.get(base.style);
    if (!read) known.set(base.style, (read = readCell(cell, style, base, covered, input)));
    return read;
  };
}

function readCell(cell: XmlElement, style: OdfStyle | undefined, { style: below, isPart }: CellBase, covered: boolean, input: OdfInput): DrawingTableCell {
  const { styles } = input, { attributes } = cell, all = below ? styles.over(below, style, 'table-cell') : style, graphic = graphicOfCell(all, styles), own = graphicOfCell(style, styles);
  const { text, listStyle } = input.text(cell, all, input), { character = {}, paragraph: lines } = listStyle?.base ?? {}, said = isPart && below ? partText(below, input) : {};
  const { fit: _, ...body } = withoutUsual(withInsets(readBody(graphic, styles.attributes(all, 'style:paragraph-properties')))), [rowSpan, columnSpan] = [integer(attributes['table:number-rows-spanned']) ?? 1, integer(attributes['table:number-columns-spanned']) ?? 1];
  const fill = isPart ? own.attributes['draw:fill'] && fillOf(own, input) : fillOf(graphic, input, 'solid');
  return defined<DrawingTableCell>({
    text: listStyle?.base ? under(text, Object.fromEntries(Object.entries(character).filter(([key, value]) => !equal(value, entryOf(said, key)))), lines) : text,
    body: Object.keys(body).length ? body : undefined, fill: fill && (isPart || fill.type !== 'none') ? fill : undefined, borders: bordersOf(style, input),
    rowSpan: rowSpan > 1 ? rowSpan : undefined, columnSpan: columnSpan > 1 ? columnSpan : undefined, merged: covered ? 'across' : undefined,
  });
}

// A text with formatting laid under its own: cells have no place for defaults.
function under(text: RichText, character: CharacterProps | undefined, props: object | undefined): RichText {
  const { borderTop: _, borderBottom: __, borderLeft: ___, borderRight: ____, ...paragraph } = (props ?? {}) as Record<string, unknown>;
  return { blocks: text.blocks.map((block) => (!isParagraph(block) ? block : {
    ...block, props: { ...paragraph, ...block.props }, content: block.content.map((inline) => ({ ...inline, props: { ...character, ...inline.props } })), ...((block.mark || (character && !block.content.length)) && { mark: { ...character, ...block.mark } }),
  })) };
}

// Which cell covers the others is known by the spans.
function cover(rows: readonly DrawingTableRow[]): readonly DrawingTableRow[] {
  const covered = new Map<string, NonNullable<DrawingTableCell['merged']>>();
  rows.forEach(({ cells }, row) => cells.forEach(({ rowSpan = 1, columnSpan = 1 }, column) => {
    if (rowSpan * columnSpan > 1 && !covered.has(`${row} ${column}`)) {
      for (let down = 0; down < Math.min(rowSpan, rows.length - row); down++) {
        for (let across = 0; across < Math.min(columnSpan, MOST_COLUMNS); across++) if (down || across) covered.set(`${row + down} ${column + across}`, down && across ? 'both' : down ? 'down' : 'across');
      }
    }
  }));
  if (!covered.size && rows.every(({ cells }) => cells.every(({ merged }) => !merged))) return rows;
  return rows.map((row, i) => ({ ...row, cells: row.cells.map(({ merged: _, ...cell }, j) => {
    const by = covered.get(`${i} ${j}`);
    return by ? { ...cell, merged: by } : cell;
  }) }));
}

// Impress takes the wider of two neighboring borders. Give that line to the cell PowerPoint paints it from:
// above or to the left, except where a cell starts partway along a merged edge.
function shareBorders(rows: readonly DrawingTableRow[]): readonly DrawingTableRow[] {
  interface Start { row: number; column: number; cell: DrawingTableCell }
  const wanted = new Map<string, Partial<CellBorders>>(), widthOf = (line: Line): number => line.fill?.type === 'none' ? -1 : line.width ?? 1;
  let above: (Start | undefined)[] = [];
  for (const [row, { cells }] of rows.entries()) {
    const current: (Start | undefined)[] = [];
    for (const [column, cell] of cells.entries()) {
      const here = cell.merged === 'across' ? current[column - 1] : cell.merged ? above[column] : { row, column, cell };
      current.push(here);
      if (!here) continue;
      for (const [other, axis, side, opposite] of [[above[column], 'column', 'top', 'bottom'], [current[column - 1], 'row', 'left', 'right']] as const) {
        if (!other || other === here || Math.max(other[axis], here[axis]) < (axis === 'row' ? row : column)) continue;
        const a = other.cell.borders?.[opposite], b = here.cell.borders?.[side];
        const line = b && (!a || widthOf(b) >= widthOf(a)) ? b : a;
        if (!line) continue;
        const [owner, edge] = here[axis] > other[axis] ? [here, side] as const : [other, opposite] as const;
        if (equal(owner.cell.borders?.[edge], line)) continue;
        const key = `${owner.row} ${owner.column}`;
        wanted.set(key, { ...wanted.get(key), [edge]: line });
      }
    }
    above = current;
  }
  return wanted.size ? rows.map((row, r) => ({ ...row, cells: row.cells.map((cell, c) => (wanted.has(`${r} ${c}`) ? { ...cell, borders: { ...cell.borders, ...wanted.get(`${r} ${c}`) } } : cell)) })) : rows;
}

// ---- writing ----

export function writeDrawingTable(frame: TableFrame, target: OdfTarget): XmlElement {
  const { table } = frame, { book, out } = target, { parts = {} } = table, shown = shownCells(table, target);
  const columns = table.columns.map(({ width }) => xml('table:table-column', {
    'table:style-name': book.style('table-column', [xml('style:table-column-properties', { 'style:column-width': toLength(width), 'style:use-optimal-column-width': 'false' })]),
  }));
  const rows = table.rows.map(({ height, cells }, row) => xml('table:table-row', {
    'table:style-name': book.style('table-row', [xml('style:table-row-properties', { 'style:row-height': height ? toLength(height) : undefined, 'style:use-optimal-row-height': height ? 'false' : 'true' })]),
  }, table.columns.map((_, column) => {
    const cell = cells[column];
    if (!cell) return xml('table:table-cell');
    const { attributes: seen, isMixed, unfilled } = shown(row, column), attributes: Record<string, string | undefined> = isMixed ? { 'draw:opacity': '100%' } : {}, children: XmlElement[] = [];
    // Without a table style an unspecified fill inherits the fill of shapes.
    // ODP has no separate layer for the solid background underneath a transparent cell.
    const below = !cell.merged && unfilled && table.fill?.type === 'solid' ? table.fill : undefined;
    writeFill(below ?? cell.fill ?? (table.style ? undefined : { type: 'none' }), attributes, out, children);
    const direction = writeBody({ ...INSETS, ...cell.body }, attributes, children), lines: Record<string, string | undefined> = {};
    writeBorders(linesOf(cell.borders), lines, out.rgb.bind(out));
    // The room inside is that of the graphic properties.
    for (const name of Object.keys(lines)) if (name.startsWith('fo:padding')) delete lines[name];
    // How high lines are is up to the cell, as it is to a shape.
    const lineHeight = cell.text?.blocks.find(isParagraph)?.props.lineHeight ?? target.lineHeight?.(frame, { row, column });
    if (lineHeight === 'size') lines['style:font-independent-line-spacing'] = 'true';
    const style = book.style('table-cell', [
      xml('style:table-cell-properties', seen), some(xml('loext:graphic-properties', attributes, children)), some(xml('style:paragraph-properties', { ...lines, ...direction })),
    ]);
    const text = target.text(cell.text, target, { drawing: frame, cell: { row, column }, defaults: cellText(table, row, column, target) });
    return xml(cell.merged ? 'table:covered-table-cell' : 'table:table-cell', {
      'table:style-name': style, 'table:number-columns-spanned': (cell.columnSpan ?? 1) > 1 || (cell.rowSpan ?? 1) > 1 ? cell.columnSpan ?? 1 : undefined, 'table:number-rows-spanned': (cell.columnSpan ?? 1) > 1 || (cell.rowSpan ?? 1) > 1 ? cell.rowSpan ?? 1 : undefined,
    }, text);
  })));
  return xml('table:table', {
    'table:template-name': (target.templateOf ?? templateName)(table),
    ...Object.fromEntries((['firstRow', 'lastRow', 'firstColumn', 'lastColumn', 'bandedRows', 'bandedColumns'] as const).map((key) => [`table:use-${USES[key]}-styles`, toBoolean(parts[key])])),
    'table:style-name': table.rtl ? book.style('table', [xml('style:table-properties', { 'style:writing-mode': 'rl-tb' })]) : undefined,
  }, columns, rows);
}
const USES = { firstRow: 'first-row', lastRow: 'last-row', firstColumn: 'first-column', lastColumn: 'last-column', bandedRows: 'banding-rows', bandedColumns: 'banding-columns' } as const;

// ---- tables in shapes ----

// In the shapes of a text document, which should have none, tables go by other names.
export function renameTables(element: XmlElement, prefix: 'table' | 'loext'): XmlElement {
  if (element.name === 'draw:text-box') return element;
  const name = element.name.replace(/^(table|loext):(?=(covered-)?table(-|$))/, `${prefix}:`);
  return { ...element, name, children: element.children.map((node) => (isElement(node) ? renameTables(node, prefix) : node)) };
}
