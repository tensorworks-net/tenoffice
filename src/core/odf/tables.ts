// Tables on slides: <table:table> in a frame (§9), whose cells have the graphic properties of shapes and the borders of
// paragraphs ↔ `DrawingTable`; and <table:table-template>, whose parts are styles of cells ↔ `DrawingTableStyle`.
import type { CellBorders, DrawingTable, DrawingTableCell, DrawingTableRow, DrawingTableStyle, Frame, Line, TableFrame, TablePart } from '../drawing/model.ts';
import { cellText } from '../drawing/paint/table.ts';
import { builtInTableStyle } from '../drawing/paint/table-styles.ts';
import { entryOf, setEntry } from '../entries.ts';
import { child, elements, xml, type XmlElement } from '../package/xml.ts';
import type { BorderLine, CharacterProps } from '../text/properties.ts';
import { isParagraph, type RichText } from '../text/text.ts';
import { fromLine, readBorders, SIDES, toLine, writeBorders } from './borders.ts';
import { writeCharacter } from './character.ts';
import type { OdfInput, OdfTarget } from './context.ts';
import { fillOf, readBody, writeBody, type Graphic } from './look.ts';
import { writeFill } from './fills.ts';
import type { OdfStyle, OdfStyles } from './styles.ts';
import { fillFrom } from './resolve.ts';
import { readTextStyle } from './text.ts';
import { defined, encodeName, integer, length, round, toBoolean, toLength } from './values.ts';

// ---- reading ----

const MOST_COLUMNS = 1000, MOST_ROWS = 10_000;
const GRAPHICS = ['style:graphic-properties', 'loext:graphic-properties'] as const;

export function graphicOfCell(style: OdfStyle | undefined, styles: OdfStyles): Graphic {
  const layers = GRAPHICS.flatMap((name) => styles.properties(style, name, 'table-cell'));
  return {
    attributes: Object.assign({}, ...GRAPHICS.map((name) => styles.attributes(style, name, 'table-cell'))),
    themed: (attribute, element) => {
      const layer = layers.findLast(({ attributes }) => entryOf(attributes, attribute) !== undefined);
      return child(layer, element) ? layer : undefined;
    },
  };
}

function bordersOf(style: OdfStyle | undefined, { styles }: OdfInput): CellBorders | undefined {
  const own = (name: string): Partial<Record<(typeof SIDES)[number], BorderLine>> => readBorders(styles.attributes(style, name, 'table-cell'), styles.merged(style, name));
  const borders = Object.fromEntries(Object.entries({ ...own('style:table-cell-properties'), ...own('style:paragraph-properties') }).map(([side, line]) => [side, toLine(line)]));
  return Object.keys(borders).length ? borders : undefined;
}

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
  const rows: DrawingTableRow[] = [];
  for (const row of inside(element, 'table:table-row')) {
    const { attributes } = row, look = styles.attributes(styles.find('table-row', attributes['table:style-name']), 'style:table-row-properties');
    const cells: DrawingTableCell[] = [];
    for (const cell of elements(row)) {
      const covered = cell.name === 'table:covered-table-cell';
      if (!covered && cell.name !== 'table:table-cell') continue;
      const name = cell.attributes['table:style-name'] ?? attributes['table:default-cell-style-name'] ?? columns[cells.length]?.cell;
      const read = readCell(cell, styles.find('table-cell', name), covered, input);
      for (let i = Math.min(integer(cell.attributes['table:number-columns-repeated']) ?? 1, MOST_COLUMNS - cells.length); i > 0; i--) cells.push(read);
    }
    const height = length(look['style:row-height'] ?? look['style:min-row-height']) ?? 0;
    for (let i = Math.min(integer(attributes['table:number-rows-repeated']) ?? 1, MOST_ROWS - rows.length); i > 0; i--) rows.push({ id: `r${rows.length + 1}`, height, cells });
  }
  const count = Math.max(columns.length, ...rows.map(({ cells }) => cells.length), 1), known = columns.reduce((sum, { width }) => sum + (width ?? 0), 0), open = count - columns.filter(({ width }) => width !== undefined).length;
  const share = open ? Math.max(0, frame.width - known) / open : 0, attributes = element.attributes, style = attributes['table:template-name'];
  const flag = (name: string): true | undefined => (attributes[`table:use-${name}-styles`] === 'true' ? true : undefined);
  const parts = defined<NonNullable<DrawingTable['parts']>>({
    firstRow: flag('first-row'), lastRow: flag('last-row'), firstColumn: flag('first-column'), lastColumn: flag('last-column'), bandedRows: flag('banding-rows'), bandedColumns: flag('banding-columns'),
  });
  const writing = styles.attributes(styles.find('table', attributes['table:style-name']), 'style:table-properties')['style:writing-mode'];
  return {
    ...(style && { style }), ...(Object.keys(parts).length && { parts }), ...(writing?.startsWith('rl') && { rtl: true }),
    columns: Array.from({ length: count }, (_, i) => ({ id: `c${i + 1}`, width: round(columns[i]?.width ?? share) })), rows: cover(rows),
  };
}

function readCell(cell: XmlElement, style: OdfStyle | undefined, covered: boolean, input: OdfInput): DrawingTableCell {
  const { attributes } = cell, graphic = graphicOfCell(style, input.styles), { text, listStyle } = input.text(cell, style, input), base = listStyle?.base;
  const body = readBody(graphic, input.styles.attributes(style, 'style:paragraph-properties')), [rowSpan, columnSpan] = [integer(attributes['table:number-rows-spanned']) ?? 1, integer(attributes['table:number-columns-spanned']) ?? 1];
  const { fit: _, ...shown } = body;
  return defined<DrawingTableCell>({
    text: base ? under(text, base.character, base.paragraph) : text, body: Object.keys(shown).length ? shown : undefined,
    fill: fillOf(graphic, input), borders: bordersOf(style, input),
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

// ---- writing ----

const some = (element: XmlElement): XmlElement | undefined => (Object.keys(element.attributes).length || element.children.length ? element : undefined);

export function writeDrawingTable(frame: TableFrame, target: OdfTarget): XmlElement {
  const { table } = frame, { book, out } = target, { parts = {} } = table;
  const columns = table.columns.map(({ width }) => xml('table:table-column', {
    'table:style-name': book.style('table-column', [xml('style:table-column-properties', { 'style:column-width': toLength(width), 'style:use-optimal-column-width': 'false' })]),
  }));
  const rows = table.rows.map(({ height, cells }, row) => xml('table:table-row', {
    'table:style-name': book.style('table-row', [xml('style:table-row-properties', { 'style:row-height': toLength(height), 'style:use-optimal-row-height': 'false' })]),
  }, table.columns.map((_, column) => {
    const cell = cells[column];
    if (!cell) return xml('table:table-cell');
    const attributes: Record<string, string | undefined> = {}, children: XmlElement[] = [];
    writeFill(cell.fill, attributes, out, children);
    const direction = writeBody(cell.body, attributes, children), lines: Record<string, string | undefined> = {};
    writeBorders(linesOf(cell.borders), lines, out.rgb.bind(out));
    // The room inside is that of the graphic properties.
    for (const name of Object.keys(lines)) if (name.startsWith('fo:padding')) delete lines[name];
    const style = book.style('table-cell', [
      some(xml('loext:graphic-properties', attributes, children)), some(xml('style:paragraph-properties', { ...lines, ...direction })),
    ]);
    const text = target.text(cell.text, target, { drawing: frame, cell: { row, column }, defaults: cellText(table, row, column, target) });
    return xml(cell.merged ? 'table:covered-table-cell' : 'table:table-cell', {
      'table:style-name': style, 'table:number-columns-spanned': (cell.columnSpan ?? 1) > 1 || (cell.rowSpan ?? 1) > 1 ? cell.columnSpan ?? 1 : undefined, 'table:number-rows-spanned': (cell.columnSpan ?? 1) > 1 || (cell.rowSpan ?? 1) > 1 ? cell.rowSpan ?? 1 : undefined,
    }, text);
  })));
  return xml('table:table', {
    'table:template-name': table.style,
    ...Object.fromEntries((['firstRow', 'lastRow', 'firstColumn', 'lastColumn', 'bandedRows', 'bandedColumns'] as const).map((key) => [`table:use-${USES[key]}-styles`, toBoolean(parts[key])])),
    'table:style-name': table.rtl ? book.style('table', [xml('style:table-properties', { 'style:writing-mode': 'rl-tb' })]) : undefined,
  }, columns, rows);
}
const USES = { firstRow: 'first-row', lastRow: 'last-row', firstColumn: 'first-column', lastColumn: 'last-column', bandedRows: 'banding-rows', bandedColumns: 'banding-columns' } as const;

const linesOf = (borders: CellBorders = {}): Partial<Record<(typeof SIDES)[number], BorderLine>> => Object.fromEntries(SIDES.flatMap((side) => {
  const line = borders[side] && fromLine(borders[side]);
  return line ? [[side, line]] : [];
}));

// ---- templates ----

const PARTS: Readonly<Record<string, TablePart>> = {
  'table:first-row': 'firstRow', 'table:last-row': 'lastRow', 'table:first-column': 'firstColumn', 'table:last-column': 'lastColumn', 'table:body': 'whole', 'table:even-rows': 'band2Horizontal', 'table:odd-rows': 'band1Horizontal',
  'table:even-columns': 'band2Vertical', 'table:odd-columns': 'band1Vertical',
};

// Those of the styles with names that are used.
export function readTableStyles(used: ReadonlySet<string>, input: OdfInput): Record<string, DrawingTableStyle> {
  const found: Record<string, DrawingTableStyle> = {};
  if (!used.size) return found;
  for (const template of input.styles.all('table:table-template')) {
    const name = template.attributes['table:name'] ?? template.attributes['text:style-name'];
    if (!name || !used.has(name)) continue;
    const parts: Record<string, NonNullable<DrawingTableStyle['parts'][TablePart]>> = {};
    for (const element of elements(template)) {
      const part = entryOf(PARTS, element.name), style = input.styles.find('table-cell', element.attributes['table:style-name'] ?? element.attributes['text:style-name']);
      if (!part || !style) continue;
      const borders = bordersOf(style, input), { bold, italic, color, font } = readTextStyle(style, input)?.base?.character ?? {}, text = defined<CharacterProps>({ bold, italic, color, font });
      parts[part] = defined<NonNullable<DrawingTableStyle['parts'][TablePart]>>({
        // Lines between cells are those around each of them.
        borders: borders && { ...borders, ...(borders.top && { insideHorizontal: borders.top }), ...(borders.left && { insideVertical: borders.left }) },
        fill: fillOf(graphicOfCell(style, input.styles), input), text: Object.keys(text).length ? text : undefined,
      });
    }
    setEntry(found, name, { name: template.attributes['table:display-name'] ?? name, parts });
  }
  return found;
}

// The styles of cells and the templates for the styles of tables that are used, for the common styles.
export function writeTableStyles(used: Iterable<string>, target: OdfTarget): XmlElement[] {
  const { out, theme } = target;
  return [...new Set(used)].flatMap((id) => {
    const style = target.tableStyle?.(id) ?? builtInTableStyle(id);
    if (!style) return [];
    const name = encodeName(id), cells: XmlElement[] = [], places: XmlElement[] = [];
    for (const [place, part] of Object.entries(PARTS)) {
      const look = style.parts[part];
      if (!look && part !== 'whole') continue;
      const attributes: Record<string, string | undefined> = {}, children: XmlElement[] = [], lines: Record<string, string | undefined> = {};
      const fill = look?.fill ?? (look?.fillStyle && fillFrom(theme?.fills[look.fillStyle.index - 1], look.fillStyle.color));
      writeFill(fill, attributes, out, children);
      const line = (side: keyof CellBorders): Line | undefined => {
        const reference = look?.borderStyles?.[side], themed = reference && theme?.lines[reference.index - 1];
        return look?.borders?.[side] ?? (themed && { ...themed, ...(themed.fill && { fill: fillFrom(themed.fill, reference.color)! }) });
      };
      writeBorders(linesOf(defined<CellBorders>({ top: line('insideHorizontal') ?? line('top'), bottom: line('insideHorizontal') ?? line('bottom'), left: line('insideVertical') ?? line('left'), right: line('insideVertical') ?? line('right') })), lines, out.rgb.bind(out));
      for (const key of Object.keys(lines)) if (key.startsWith('fo:padding')) delete lines[key];
      const cell = `${name}-${place.slice(6)}`;
      cells.push(xml('style:style', { 'style:name': cell, 'style:family': 'table-cell' },
        some(xml('loext:graphic-properties', attributes, children)), some(xml('style:paragraph-properties', lines)),
        writeCharacter(look?.text, { font: (family) => out.font(family), rgb: out.rgb.bind(out) })));
      places.push(xml(place, { 'table:style-name': cell }));
    }
    const range = { 'table:first-row-start-column': 'row', 'table:first-row-end-column': 'row', 'table:last-row-start-column': 'row', 'table:last-row-end-column': 'row' };
    return [...cells, xml('table:table-template', { 'table:name': id, ...range }, places)];
  });
}
