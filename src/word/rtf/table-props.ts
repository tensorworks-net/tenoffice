// The formatting of tables, which RTF has row by row: \trowd, what holds for the row, and then for each cell what it is like
// and with \cellx where it ends.
import { entryOf } from '../../core/entries.ts';
import type { Revision } from '../../core/text/properties.ts';
import { writeDate } from '../doc/values.ts';
import type { AnchorPosition, CellProps, RowProps, TableBorders, TableProps, TableWidth, TextDirection } from '../model.ts';
import { flag, oneOf, reading, twipsOf, wordsOf, writeProps, type Codec, type Mutable, type ReadWord } from './codec.ts';
import type { Slot, WriteContext } from './context.ts';
import { innerSide, shading, writeLine } from './values.ts';

interface Measure { readonly value?: number; readonly unit?: number }
type Edge = 'top' | 'bottom' | 'start' | 'end';
type Edges = Readonly<Partial<Record<Edge, Measure>>>;

export interface RawCell extends Omit<CellProps, 'width' | 'margins'> {
  readonly right?: number;                 // where it ends, in twips
  readonly across?: 'start' | 'continue';  // merged with the cell before it
  readonly preferred?: Measure;
  readonly padding?: Edges;
  readonly isInserted?: boolean;
  readonly insertedBy?: number;
  readonly insertedAt?: number;
  readonly isDeleted?: boolean;
  readonly deletedBy?: number;
  readonly deletedAt?: number;
}

export interface RawRow {
  readonly cells: readonly RawCell[];
  readonly left?: number;
  readonly gap?: number;                   // half of what is between the text of two cells
  readonly row: RowProps;
  readonly table: TableProps;              // what holds for all of the table, if all rows say it
  readonly borders?: TableBorders;
  readonly padding?: Edges;
  readonly spacing?: Edges;
  readonly preferred?: Measure;
  readonly before?: Measure;
  readonly after?: Measure;
  readonly indent?: Measure;
  readonly last?: boolean;
  readonly index?: number;
  readonly changedBy?: number;
  readonly changedAt?: number;
  readonly was?: RawRow;                   // before that
}
type Row = Mutable<RawRow>;
type Cell = Mutable<RawCell>;

export const NEW_ROW: RawRow = { cells: [], row: {}, table: {} };

// ---- measures: a number and its unit, each a word ----

const AUTO = 1, PERCENT = 2, TWIPS = 3;
export const widthOf = ({ value, unit }: Measure = {}): TableWidth | undefined =>
  (unit === AUTO ? 'auto' : value === undefined || unit === 0 ? undefined : unit === PERCENT ? { percent: value / 5000 } : unit === TWIPS || unit === undefined ? value / 20 : undefined);
export const pointsOf = (measure: Measure | undefined): number | undefined => (measure?.value === undefined || (measure.unit ?? TWIPS) !== TWIPS ? undefined : measure.value / 20);

const writeWidth = (width: TableWidth | undefined, value: string, unit: string): string =>
  (width === undefined ? '' : width === 'auto' ? `\\${unit}${AUTO}` : typeof width === 'object' ? `\\${unit}${PERCENT}\\${value}${Math.round(width.percent * 5000)}` : `\\${unit}${TWIPS}\\${value}${twipsOf(width)}`);

type MeasureKey = 'preferred' | 'before' | 'after' | 'indent';
function measured<P>(key: MeasureKey & keyof P, value: string, unit: string): Codec<P> {
  const change = (part: 'value' | 'unit'): ReadWord<P> => (props, number = 0) => { (props as Record<string, unknown>)[key] = { ...(props[key] as Measure | undefined), [part]: number }; };
  return reading<P>({ [value]: change('value'), [unit]: change('unit') });
}

const EDGES: Readonly<Record<string, Edge>> = { t: 'top', b: 'bottom', l: 'start', r: 'end' };
// Word has the top and the left of a cell the wrong way around, and always had, so that is what these words mean.
const CELL_EDGES: Readonly<Record<string, Edge>> = { l: 'top', b: 'bottom', t: 'start', r: 'end' };

function edges<P>(key: 'padding' | 'spacing', prefix: string, names = EDGES): Codec<P> {
  const change = (edge: Edge, part: 'value' | 'unit'): ReadWord<P> => (props, number = 0) => {
    const now = (props as { [K in typeof key]?: Edges })[key];
    (props as { [K in typeof key]?: Edges })[key] = { ...now, [edge]: { ...now?.[edge], [part]: number } };
  };
  return reading<P>(Object.fromEntries(Object.entries(names).flatMap(([letter, edge]) => [[`${prefix}${letter}`, change(edge, 'value')], [`${prefix}f${letter}`, change(edge, 'unit')]])));
}
export function writeEdges(margins: Readonly<Partial<Record<Edge, number>>> | undefined, prefix: string, names = EDGES): string {
  if (!margins) return '';
  return Object.entries(names).map(([letter, edge]) => (margins[edge] === undefined ? '' : `\\${prefix}${letter}${twipsOf(margins[edge])}\\${prefix}f${letter}${TWIPS}`)).join('');
}

const borders = <P>(on: 'row' | 'cell', words: Readonly<Record<string, keyof TableBorders>>): Codec<P> => ({
  words: Object.fromEntries(Object.entries(words).map(([word, key]): [string, ReadWord<P>] => {
    const side = innerSide(on, key);
    return [word, (props, _, context) => { side.set(props, undefined); context.side = side; }];
  })),
  write(props, context) {
    const lines = (props as { readonly borders?: TableBorders }).borders;
    return lines ? Object.entries(words).map(([word, key]) => writeLine(lines[key], word, context, on === 'cell' ? '\\brdrtbl' : '\\brdrnone')).join('') : '';
  },
});

// ---- rows ----

const inRow = (change: (row: Mutable<RowProps>, value: number) => void, otherwise = 0): ReadWord<RawRow> => (props, value = otherwise) => {
  const row = { ...props.row };
  change(row, value);
  props.row = row;
};
const inTable = (change: (table: Mutable<TableProps>, value: number) => void, otherwise = 0): ReadWord<RawRow> => (props, value = otherwise) => {
  const table = { ...props.table };
  change(table, value);
  props.table = table;
};

const LOOK = { tbllkhdrrows: 'firstRow', tbllklastrow: 'lastRow', tbllkhdrcols: 'firstColumn', tbllklastcol: 'lastColumn' } as const;

type Floating = NonNullable<TableProps['floating']>;
const floating = (change: (floating: Mutable<Floating>, value: number) => void): ReadWord<RawRow> => inTable((table, value) => {
  const now = { ...table.floating };
  change(now, value);
  table.floating = now;
});
const place = (axis: 'x' | 'y', change: (value: number) => Partial<AnchorPosition>): ReadWord<RawRow> => floating((now, value) => {
  now[axis] = { relativeTo: axis === 'x' ? 'column' : 'margin', ...now[axis], ...change(value) };
});
const FROM_X = { tphcol: 'column', tphmrg: 'margin', tphpg: 'page' } as const, FROM_Y = { tpvmrg: 'margin', tpvpara: 'paragraph', tpvpg: 'page' } as const;
const AT_X = { tposxl: 'left', tposxc: 'center', tposxr: 'right', tposxi: 'inside', tposxo: 'outside' } as const;
const AT_Y = { tposyt: 'top', tposyc: 'center', tposyb: 'bottom', tposyin: 'inside', tposyout: 'outside' } as const;
const DISTANCES = { Left: 'start', Right: 'end', Top: 'top', Bottom: 'bottom' } as const;
const each = <T>(table: Readonly<Record<string, T>>, read: (value: T) => ReadWord<RawRow>): Record<string, ReadWord<RawRow>> =>
  Object.fromEntries(Object.entries(table).map(([word, value]) => [word, read(value)]));

const raw = (key: 'left' | 'gap' | 'index' | 'changedBy' | 'changedAt', word: string): Codec<RawRow> => reading<RawRow>({ [word]: (props, value = 0) => { props[key] = value; } });

const ROW: readonly Codec<RawRow>[] = [
  raw('index', 'irow'), raw('left', 'trleft'), raw('gap', 'trgaph'), raw('changedBy', 'trauth'), raw('changedAt', 'trdate'),
  reading<RawRow>({
    lastrow: (props) => { props.last = true; },
    ts: (props, value = 0, context) => { const style = context.style(value, 'table'); if (style !== undefined) props.table = { ...props.table, style }; },
    trrh: inRow((row, value) => { if (value) row.height = { points: Math.abs(value) / 20, rule: value < 0 ? 'exactly' : 'atLeast' }; else delete row.height; }),
    trhdr: inRow((row, value) => { row.header = value !== 0; }, 1),
    trkeep: inRow((row, value) => { row.cantSplit = value !== 0; }, 1),
    trql: inRow((row) => { row.align = 'start'; }), trqc: inRow((row) => { row.align = 'center'; }), trqr: inRow((row) => { row.align = 'end'; }),
    rtlrow: inTable((table) => { table.rtl = true; }), taprtl: inTable((table) => { table.rtl = true; }), ltrrow: inTable((table) => { delete table.rtl; }),
    trautofit: inTable((table, value) => { table.layout = value ? 'auto' : 'fixed'; }),
    tscbandsh: inTable((table, value) => { table.rowBandSize = value; }), tscbandsv: inTable((table, value) => { table.columnBandSize = value; }),
    ...each(LOOK, (part) => inTable((table) => { table.look = { ...table.look, [part]: true }; })),
    tbllknorowband: inTable((table) => { table.look = { ...table.look, bandedRows: false }; }), tbllknocolband: inTable((table) => { table.look = { ...table.look, bandedColumns: false }; }),
    ...each(FROM_X, (relativeTo) => place('x', () => ({ relativeTo }))), ...each(FROM_Y, (relativeTo) => place('y', () => ({ relativeTo }))),
    ...each(AT_X, (align) => place('x', () => ({ align }))), ...each(AT_Y, (align) => place('y', () => ({ align }))),
    tposx: place('x', (value) => ({ offset: value / 20 })), tposnegx: place('x', (value) => ({ offset: value / 20 })),
    tposy: place('y', (value) => ({ offset: value / 20 })), tposnegy: place('y', (value) => ({ offset: value / 20 })),
    ...Object.fromEntries(Object.entries(DISTANCES).map(([side, key]) => [`tdfrmtxt${side}`, floating((now, value) => { now.margin = { ...now.margin, [key]: value / 20 }; })])),
    tabsnoovrlp: floating((now) => { now.overlap = false; }),
  }),
  measured<RawRow>('preferred', 'trwWidth', 'trftsWidth'), measured<RawRow>('before', 'trwWidthB', 'trftsWidthB'), measured<RawRow>('after', 'trwWidthA', 'trftsWidthA'),
  measured<RawRow>('indent', 'tblind', 'tblindtype'),
  edges<RawRow>('padding', 'trpadd'), edges<RawRow>('spacing', 'trspd'),
  borders<RawRow>('row', { trbrdrt: 'top', trbrdrl: 'start', trbrdrb: 'bottom', trbrdrr: 'end', trbrdrh: 'insideHorizontal', trbrdrv: 'insideVertical' }),
];

// ---- cells ----

const DIRECTIONS: Readonly<Record<string, TextDirection>> = { cltxlrtb: 'horizontal', cltxtbrl: 'down', cltxbtlr: 'up', cltxlrtbv: 'horizontalRotated', cltxtbrlv: 'eastAsian' };

const number = (key: 'insertedBy' | 'insertedAt' | 'deletedBy' | 'deletedAt', word: string): Codec<RawCell> => reading<RawCell>({ [word]: (props, value = 0) => { props[key] = value; } });

const CELL: readonly Codec<RawCell>[] = [
  { words: {
    clmgf: (props) => { props.across = 'start'; }, clmrg: (props) => { props.across = 'continue'; },
    clvmgf: (props) => { props.merge = 'start'; }, clvmrg: (props) => { props.merge = 'continue'; },
  }, write: ({ merge }) => (merge ? `\\${merge === 'start' ? 'clvmgf' : 'clvmrg'}` : '') },
  oneOf<RawCell, 'verticalAlign'>('verticalAlign', { clvertalt: 'top', clvertalc: 'center', clvertalb: 'bottom' }),
  borders<RawCell>('cell', { clbrdrt: 'top', clbrdrl: 'start', clbrdrb: 'bottom', clbrdrr: 'end', cldglu: 'diagonalDown', cldgll: 'diagonalUp' }),
  shading<RawCell>('shading', { prefix: 'cl', shade: 'clshdng', fill: 'clcbpat', color: 'clcfpat' }),
  oneOf<RawCell, 'direction'>('direction', DIRECTIONS),
  edges<RawCell>('padding', 'clpad', CELL_EDGES),
  { words: { clNoWrap: (props) => { props.noWrap = true; } }, write: ({ noWrap }) => (noWrap ? '\\clNoWrap' : '') },
  { words: { clFitText: (props) => { props.fitText = true; } }, write: ({ fitText }) => (fitText ? '\\clFitText' : '') },
  flag('hideMark', 'clhidemark'),
  measured<RawCell>('preferred', 'clwWidth', 'clftsWidth'),
  reading<RawCell>({ clins: (props) => { props.isInserted = true; }, cldel: (props) => { props.isDeleted = true; } }),
  number('insertedBy', 'clinsauth'), number('insertedAt', 'clinsdttm'), number('deletedBy', 'cldelauth'), number('deletedAt', 'cldeldttm'),
];

export const ROW_WORDS: ReadonlyMap<string, ReadWord<RawRow>> = wordsOf(ROW), CELL_WORDS: ReadonlyMap<string, ReadWord<RawCell>> = wordsOf(CELL);

// ---- table styles: the same under names of their own ----

const STYLE_CELL: readonly Codec<RawCell>[] = [
  borders<RawCell>('cell', { tsbrdrt: 'top', tsbrdrl: 'start', tsbrdrb: 'bottom', tsbrdrr: 'end', tsbrdrh: 'insideHorizontal', tsbrdrv: 'insideVertical', tsbrdrdgl: 'diagonalDown', tsbrdrdgr: 'diagonalUp' }),
  shading<RawCell>('shading', { prefix: 'ts', shade: 'tscellpct', fill: 'tscellcbpat', color: 'tscellcfpat' }),
  oneOf<RawCell, 'verticalAlign'>('verticalAlign', { tsvertalt: 'top', tsvertalc: 'center', tsvertalb: 'bottom' }),
  { words: { tsnowrap: (props) => { props.noWrap = true; } }, write: ({ noWrap }) => (noWrap ? '\\tsnowrap' : '') },
  edges<RawCell>('padding', 'tscellpadd'),
];
export const STYLE_CELL_WORDS: ReadonlyMap<string, ReadWord<RawCell>> = wordsOf(STYLE_CELL);
export const writeStyleCell = (cell: CellProps, context: WriteContext): string => {
  const { margins, width: _, ...rest } = cell;
  return writeProps<RawCell>(rest, STYLE_CELL, context) + writeEdges(margins, 'tscellpadd');
};

// ---- writing ----

export function writeRowProps(row: RowProps, table: TableProps, context: WriteContext): string {
  const { height, header, cantSplit, align = table.align } = row;
  const { layout, rowBandSize, columnBandSize, look, rtl, floating: float, style, width, indent, cellMargins, cellSpacing = row.cellSpacing } = table;
  const number = style === undefined ? undefined : context.style(style);
  return `${number === undefined ? '' : `\\ts${number}`}${rtl ? '\\rtlrow' : ''}${align && align !== 'start' ? `\\trq${align === 'center' ? 'c' : 'r'}` : ''}`
    + `${height ? `\\trrh${(height.rule === 'exactly' ? -1 : 1) * twipsOf(height.points)}` : ''}${header ? '\\trhdr' : ''}${cantSplit ? '\\trkeep' : ''}`
    + writeProps<RawRow>({ ...NEW_ROW, ...(table.borders && { borders: table.borders }) }, ROW, context)
    + `${writeWidth(width, 'trwWidth', 'trftsWidth')}${writeWidth(row.widthBefore, 'trwWidthB', 'trftsWidthB')}${writeWidth(row.widthAfter, 'trwWidthA', 'trftsWidthA')}`
    + `${layout === 'fixed' ? '\\trautofit0' : '\\trautofit1'}${writeEdges(cellMargins, 'trpadd')}`
    + `${indent === undefined ? '' : `\\tblind${twipsOf(indent)}\\tblindtype${TWIPS}`}` // after the margins, by which LibreOffice moves the table
    + `${cellSpacing ? writeEdges({ top: cellSpacing, bottom: cellSpacing, start: cellSpacing, end: cellSpacing }, 'trspd') : ''}`
    + `${rowBandSize ? `\\tscbandsh${rowBandSize}` : ''}${columnBandSize ? `\\tscbandsv${columnBandSize}` : ''}${float ? writeFloating(float) : ''}`
    + `${look ? `${Object.entries(LOOK).map(([word, part]) => (look[part] ? `\\${word}` : '')).join('')}${look.bandedRows ? '' : '\\tbllknorowband'}${look.bandedColumns ? '' : '\\tbllknocolband'}` : ''}`;
}

function writeFloating({ x, y, margin, overlap }: Floating): string {
  const word = (table: Readonly<Record<string, string>>, value: string | undefined): string => { const name = Object.keys(table).find((key) => entryOf(table, key) === value); return name ? `\\${name}` : ''; };
  const at = (position: AnchorPosition | undefined, froms: Readonly<Record<string, string>>, ats: Readonly<Record<string, string>>, axis: string): string => (!position ? ''
    : word(froms, position.relativeTo) + (position.align ? word(ats, position.align) : position.offset === undefined ? '' : `\\tpos${position.offset < 0 ? 'neg' : ''}${axis}${twipsOf(position.offset)}`));
  return at(x, FROM_X, AT_X, 'x') + at(y, FROM_Y, AT_Y, 'y')
    + (margin ? Object.entries(DISTANCES).map(([side, key]) => (margin[key] === undefined ? '' : `\\tdfrmtxt${side}${twipsOf(margin[key])}`)).join('') : '') + (overlap === false ? '\\tabsnoovrlp' : '');
}

const writeRevision = (word: string, { author, date }: Revision, context: WriteContext): string => `\\${word}\\${word}auth${context.author(author)}${date ? `\\${word}dttm${writeDate(date) | 0}` : ''}`;

export function writeCellProps(cell: CellProps, context: WriteContext): string {
  const { width, margins, inserted, deleted, ...rest } = cell;
  return writeProps<RawCell>(rest, CELL, context) + writeEdges(margins, 'clpad', CELL_EDGES) + writeWidth(width, 'clwWidth', 'clftsWidth')
    + (inserted ? writeRevision('clins', inserted, context) : '') + (deleted ? writeRevision('cldel', deleted, context) : '');
}
export type { Slot, Row, Cell };
