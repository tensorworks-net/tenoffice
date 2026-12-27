// Tables (§9). Cells that others are spread over are there too, as covered cells; in Word only those below are.
import { readBorders, readPadding } from '../../core/odf/borders.ts';
import { readShading } from '../../core/odf/shading.ts';
import type { OdfStyle } from '../../core/odf/styles.ts';
import { defined, integer, length, percent, round, words, type Attributes, type Mutable } from '../../core/odf/values.ts';
import { isHollow } from '../../core/odf/codec.ts';
import { child, elements, serialize, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { Shading } from '../../core/text/properties.ts';
import { isParagraph, richText, type RichText } from '../../core/text/text.ts';
import type { CellProps, RowProps, Table, TableCell, TableProps, TableRow, TextDirection } from '../model.ts';
import type { OdtInput } from './context.ts';
import { isDivided, joinParts } from './sub-tables.ts';

const MOST_COLUMNS = 1024;
export const ALIGNS = words<NonNullable<TableProps['align']>>({ left: 'start', center: 'center', right: 'end' });
export const VERTICAL = words<NonNullable<CellProps['verticalAlign']>>({ top: 'top', middle: 'center', bottom: 'bottom' });
export const DIRECTIONS = words<TextDirection>({ 'tb-rl': 'down', 'bt-lr': 'up' });

const except = (attributes: Attributes, known: RegExp): Attributes => Object.fromEntries(Object.entries(attributes).filter(([name]) => !known.test(name) && !name.startsWith('xmlns')));
const keep = (name: string, attributes: Attributes, known: RegExp, of?: XmlElement): string => {
  const rest = except(attributes, known), pictures = [...elements(of, 'style:background-image')].filter((image) => !isHollow(image));
  return Object.keys(rest).length || pictures.length ? serialize(xml(name, rest, pictures)) : '';
};

function* columnsOf(parent: XmlElement): Generator<XmlElement> {
  for (const element of elements(parent)) {
    if (element.name === 'table:table-column') yield element;
    else if (/^table:table-(columns|header-columns|column-group)$/.test(element.name)) yield* columnsOf(element);
  }
}
function* rowsOf(parent: XmlElement, header = false): Generator<{ readonly element: XmlElement; readonly header: boolean }> {
  for (const element of elements(parent)) {
    if (element.name === 'table:table-row') yield { element, header };
    else if (/^table:table-(rows|header-rows|row-group)$/.test(element.name)) yield* rowsOf(element, header || element.name === 'table:table-header-rows');
  }
}

// `read` reads the text of a cell, `room` is how wide the text around the table is. `onNewPage`: a page break before the table, which Word has on the first paragraph in it.
export function readTable(element: XmlElement, input: OdtInput, read: (cell: XmlElement, width: number) => RichText, onNewPage: boolean, room: number): Table {
  const { styles } = input, { attributes } = element, style = styles.find('table', attributes['table:style-name']), look = styles.attributes(style, 'style:table-properties');
  const widths: number[] = [], usual: (string | undefined)[] = [];
  const total = widthOf(look, room), shares: number[] = [];
  for (const column of columnsOf(element)) {
    const own = styles.attributes(styles.find('table-column', column.attributes['table:style-name']), 'style:table-column-properties'), relative = Number.parseFloat(own['style:rel-column-width'] ?? '') || 0;
    for (let i = Math.min(integer(column.attributes['table:number-columns-repeated']) ?? 1, MOST_COLUMNS - widths.length); i > 0; i--) {
      widths.push(length(own['style:column-width']) ?? 0);
      shares.push(relative);
      usual.push(column.attributes['table:default-cell-style-name']);
    }
  }
  const columns = fitted(widths, shares, total);

  const rows: TableRow[] = [], open: (Spread | undefined)[] = [], parts = new Map<TableCell, Table>(), { repeats } = input.shared;
  for (const { element: row, header } of rowsOf(element)) {
    for (let left = integer(row.attributes['table:number-rows-repeated']) ?? 1, isFirst = true; left > 0 && (isFirst || repeats.left > 0); left--, isFirst = false) {
      const one = readRow(row, header, { columns, usual, open, parts, input, read });
      if (!one.cells.length) break; // A row needs a cell or a covered cell, even if it is empty.
      if (!isFirst) repeats.left -= 1 + one.cells.length;
      rows.push(one);
    }
  }
  const whole: Table = { type: 'table', block: true, props: tableProps(element, look, style), columns, rows }, table = parts.size ? joinParts(whole, parts, MOST_COLUMNS) : whole;
  const [first, ...others] = table.rows, cell = first?.cells[0];
  if (!onNewPage || !cell) return table;
  const start = { ...first!, cells: [{ ...cell, content: { blocks: cell.content.blocks.map((block, i) => (i === 0 && isParagraph(block) ? { ...block, props: { ...block.props, pageBreakBefore: true } } : block)) } }, ...first!.cells.slice(1)] };
  return { ...table, rows: [start, ...others] };
}

// A table between the margins has their distance, whatever width is said besides.
function widthOf(look: Attributes, room: number): number {
  const align = look['table:align'], relative = percent(look['style:rel-width']), margin = (side: string): number => length(look[`fo:margin-${side}`] ?? look[`fo_:margin-${side}`] ?? look['fo:margin']) ?? 0;
  if (align === undefined || align === 'margins') return Math.max(room - margin('left') - margin('right'), 0);
  return relative !== undefined ? round(relative * room) : length(look['style:width']) ?? room;
}

// The columns share the width of the table, by what each says of its own.
function fitted(widths: readonly number[], shares: readonly number[], total: number): readonly number[] {
  const all = (of: readonly number[]): number => of.reduce((sum, one) => sum + one, 0), given = all(widths), whole = widths.every((width) => width > 0);
  if (!total || (whole && Math.abs(given - total) < 1)) return widths;
  const by = shares.every((share) => share > 0) ? shares : whole ? widths : widths.map(() => 1), sum = all(by);
  return by.map((one) => round((one / sum) * total));
}

const KNOWN_TABLE = /^(style:(width|rel-width|page-number|writing-mode)|table:align|fo_?:(margin-left|margin-top|margin-bottom|break-before|break-after|background-color))$/;
// Lines of neighbors come together for us, and stay by themselves here if nothing is said.
const besides = ({ 'table:border-model': model = 'separating', ...look }: Attributes, properties: XmlElement | undefined): string =>
  keep('style:table-properties', model === 'collapsing' ? look : { ...look, 'table:border-model': model }, KNOWN_TABLE, properties);

function tableProps(element: XmlElement, look: Attributes, style: OdfStyle | undefined): TableProps {
  const { attributes } = element, width = length(look['style:width']), relative = percent(look['style:rel-width']), align = look['table:align'], margin = length(look['fo:margin-left'] ?? look['fo_:margin-left']);
  const properties = child(style?.element, 'style:table-properties'), side = ALIGNS.read(align), between = align === undefined || align === 'margins';
  const [spaceBefore, spaceAfter] = ['top', 'bottom'].map((side) => length(look[`fo:margin-${side}`] ?? look[`fo_:margin-${side}`] ?? look['fo:margin']) || undefined);
  return defined<TableProps>({
    spaceBefore, spaceAfter, width: relative ? { percent: relative } : between ? (width === undefined || !margin ? { percent: 1 } : width) : width, align: side === 'start' ? undefined : side,
    indent: margin && side !== 'center' && side !== 'end' ? margin : undefined, layout: 'fixed', cellMargins: { top: 0, start: 0, bottom: 0, end: 0 },
    shading: properties && shadingOf(look['fo:background-color'], properties, 'loext:background-complex-color'), rtl: look['style:writing-mode'] === 'rl-tb' || undefined,
    title: textContent(child(element, 'table:title')) || undefined, description: textContent(child(element, 'table:desc')) || undefined,
    extra: `${keep('table:table', attributes, /^(table:style-name|xml:id)$/)}${besides(look, properties)}` || undefined,
  });
}

// ---- rows ----

interface Spread { left: number; readonly span: number; readonly props: CellProps } // a cell that covers those below it
interface Place {
  readonly columns: readonly number[];
  readonly usual: readonly (string | undefined)[];
  readonly open: (Spread | undefined)[];
  readonly parts: Map<TableCell, Table>;   // the tables that cells are divided by
  readonly input: OdtInput;
  readonly read: (cell: XmlElement, width: number) => RichText;
}

function readRow(row: XmlElement, header: boolean, place: Place): TableRow {
  const { styles, shared: { repeats } } = place.input, style = styles.find('table-row', row.attributes['table:style-name']), look = styles.attributes(style, 'style:table-row-properties'), cells: TableCell[] = [];
  const background = child(style?.element, 'style:table-row-properties'), shading = background && shadingOf(look['fo:background-color'], background, 'loext:background-complex-color');
  let column = 0, covered = 0;             // up to where the last cell goes
  for (const cell of elements(row)) {
    if (cell.name !== 'table:table-cell' && cell.name !== 'table:covered-table-cell') continue;
    for (let left = Math.min(integer(cell.attributes['table:number-columns-repeated']) ?? 1, MOST_COLUMNS - column), isFirst = true; left > 0 && (isFirst || repeats.left > 0); left--, isFirst = false) {
      if (!isFirst) repeats.left--;
      const above = place.open[column];
      if (cell.name === 'table:table-cell') {
        const { props, down } = cellProps(cell, column, place), span = props.span ?? 1;
        const one: TableCell = { props: shading && !props.shading ? { ...props, shading } : props, content: place.read(cell, props.width as number) }, [inner] = one.content.blocks;
        if (inner?.type === 'table' && isDivided(cell)) place.parts.set(one, inner as Table);
        cells.push(one);
        place.open[column] = down > 1 ? { left: down - 1, span, props } : undefined;
        covered = column + span;
      } else if (column >= covered) {
        cells.push(above ? { props: { ...above.props, merge: 'continue' }, content: richText() } : { props: {}, content: richText() });
        covered = column + (above?.span ?? 1);
        if (above && --above.left <= 0) place.open[column] = undefined;
      }
      column++;
    }
  }
  const exactly = length(look['style:row-height']), least = length(look['style:min-row-height']), points = exactly ?? least, together = look['fo:keep-together'] ?? look['fo_:keep-together'];
  const props = defined<RowProps>({
    height: points ? { points, rule: exactly === undefined ? 'atLeast' : 'exactly' } : undefined, header: header || undefined, cantSplit: together === 'always' || look['style:keep-together'] === 'false' || undefined,
    hidden: row.attributes['table:visibility'] === 'collapse' || undefined,
  });
  return { props, cells };
}

const KNOWN_CELL = /^(fo_?:(border|padding|background-color|wrap-option).*|style:(border-line-width.*|vertical-align|writing-mode|glyph-orientation-vertical)|loext:writing-mode)$/;
// No color of its own lets that of the row and the table be seen.
const shadingOf = (...of: Parameters<typeof readShading>): Shading | undefined => {
  const shading = readShading(...of);
  return shading?.fill && 'auto' in shading.fill ? undefined : shading;
};
const SPANS = /^(table:(style-name|number-(columns|rows)-(spanned|repeated))|xml:id)$/, WITHOUT_VALUE = new RegExp(`${SPANS.source}|^office:value-type$`), NUMBERS: ReadonlySet<string> = new Set(['float', 'percentage', 'currency']);

function cellProps(cell: XmlElement, column: number, { columns, usual, input: { styles } }: Place): { readonly props: CellProps; readonly down: number } {
  const { attributes } = cell, style = styles.find('table-cell', attributes['table:style-name'] ?? usual[column]), look = styles.attributes(style, 'style:table-cell-properties'), element = styles.merged(style, 'style:table-cell-properties');
  const span = Math.max(1, Math.min(integer(attributes['table:number-columns-spanned']) ?? 1, MOST_COLUMNS)), down = Math.max(1, integer(attributes['table:number-rows-spanned']) ?? 1);
  const { top, right, bottom, left } = readBorders(look, element), borders = defined({ top: bare(top), start: bare(left), bottom: bare(bottom), end: bare(right) });
  const sides = defined<Mutable<NonNullable<CellProps['margins']>>>({ top: readPadding(look, 'top'), start: readPadding(look, 'left'), bottom: readPadding(look, 'bottom'), end: readPadding(look, 'right') });
  const width = columns.slice(column, column + span).reduce((sum, one) => sum + one, 0);
  return {
    down, props: defined<CellProps>({
      width: width ? round(width) : undefined, span: span > 1 ? span : undefined, merge: down > 1 ? 'start' : undefined, borders: Object.keys(borders).length ? borders : undefined, margins: Object.keys(sides).length ? sides : undefined,
      shading: element && shadingOf(look['fo:background-color'], element, 'loext:background-complex-color'), verticalAlign: look['style:vertical-align'] === 'top' ? undefined : VERTICAL.read(look['style:vertical-align']), direction: DIRECTIONS.read(look['loext:writing-mode'] ?? look['style:writing-mode'] ?? (look['style:glyph-orientation-vertical'] === '0' ? 'bt-lr' : undefined)),
      noWrap: look['fo:wrap-option'] === 'no-wrap' || undefined, extra: `${keep('table:table-cell', attributes, NUMBERS.has(attributes['office:value-type'] ?? '') && !attributes['office:value'] ? WITHOUT_VALUE : SPANS)}${keep('style:table-cell-properties', look, KNOWN_CELL, element)}` || undefined,
    }),
  };
}

// The room inside is that of the cell.
const bare = <T extends { readonly space?: number }>(line: T | undefined): Omit<T, 'space'> | undefined => {
  if (!line) return undefined;
  const { space: _, ...rest } = line;
  return rest;
};
