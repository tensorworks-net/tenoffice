// Properties of tables ([MS-DOC] 2.6.3). The file has them with every row: how the table is, how the row is, and where its
// cells end and how each of them is. table.ts makes tables of such rows.
import type { Reader } from '../../core/image/reader.ts';
import type { BorderLine, Shading } from '../../core/text/properties.ts';
import type { CellMargins, CellProps, RowProps, TableBorders, TableProps, TableWidth } from '../model.ts';
import type { ReadContext, WriteContext } from './context.ts';
import { TEXT_FLOWS } from './section.ts';
import { applyPrls, changesOf, choice, codecs, flag, i16, LONGEST, oneOf, property, u16, type Codec, type Codecs, type Mutable, type Prl } from './sprm.ts';
import {
  isPlain, lineOfType, NO_BORDER, readBorder, readBorder80, readChange, readColor, readShading, readShading80, writeBorder, writeShading,
} from './values.ts';

export interface RawCell extends Mutable<CellProps> {
  joined?: boolean;                        // part of the cell before it
}

export interface RawRow {
  readonly table: Mutable<TableProps>;
  readonly row: Mutable<RowProps>;
  readonly cell: Mutable<CellProps>;       // of all cells, in table styles
  readonly cells: RawCell[];
  edges: number[];                         // where the cells begin, and at the end where the last one ends, in twips
  left?: number;                           // where the row begins, at the text in its first cell, if the edges do not say it
  gap: number;                             // from there to the edge of the cell
  isLogical?: boolean;                     // `align` counts from where text starts
  anchors?: number;
  x?: number;
  y?: number;
  hasShadingOfStyle?: boolean;
  nesting?: number;                        // of web pages: rows with different ones are different tables
}

export const USUAL_MARGIN = 5.4;             // between the edge of a cell and its text, if nothing else is said

// What the indent of a table is more than where its leftmost cell begins: it is said of the text in its first cell, but of
// the edge in a table that is in another, without the outer half of the line there. So it is in all of Word's files.
export function insetOf({ cellMargins, borders }: TableProps, first: CellProps | undefined, isInner: boolean): number {
  const line = first?.borders?.start ?? borders?.start;
  return isInner ? -(line && line.style !== 'none' ? line.width / 2 : 0) : first?.margins?.start ?? cellMargins?.start ?? USUAL_MARGIN;
}
export const newRow = (): RawRow => ({ table: {}, row: {}, cell: {}, cells: [], edges: [0], left: 0, gap: 0 });

// ---- parts of rows ----

// A property that is one of the table's, the row's or, in a style, all cells'.
const part = <K extends 'table' | 'row' | 'cell'>(key: K, codec: Codec<RawRow[K]>): Codec<RawRow> => ({
  read(value, props, context) { codec.read(value, props[key] as Mutable<RawRow[K]>, context); },
  ...(codec.write && { write: (props: RawRow, context: WriteContext) => codec.write!(props[key], context) }),
});

// The width of something: a kind of unit, and how many.
const NONE = 0, AUTO = 1, PERCENT = 2, TWIPS = 3, MOST_PERCENT = 30000;
function readWidth(value: Reader): TableWidth | undefined {
  const unit = value.u8(), width = value.i16();
  return unit === AUTO ? 'auto' : unit === PERCENT ? { percent: width / 5000 } : unit === TWIPS || unit === 0x13 ? width / 20 : undefined;
}
export const writeWidth = (width: TableWidth | undefined, least = 0): readonly number[] =>
  (width === undefined ? [NONE, 0, 0] : width === 'auto' ? [AUTO, 0, 0] : typeof width === 'number' ? [TWIPS, ...i16(Math.max(least, width * 20))] : [PERCENT, ...i16(Math.max(0, Math.min(MOST_PERCENT, width.percent * 5000)))]);

// ---- cells ----

const MAX_CELLS = 63;
const newCell = (): RawCell => ({});

// What is done to a stretch of cells: from the first up to before the second.
const stretch = (apply: (cell: RawCell, value: Reader, index: number, context: ReadContext) => void): Codec<RawRow> => ({
  read(value, { cells }, context) {
    const first = value.u8(), end = Math.min(value.u8(), cells.length), from = value.at;
    for (let i = first; i < end; i++) {
      value.at = from;
      apply(cells[i]!, value, i - first, context);
    }
  },
});

const SIDES = [['top', 1], ['start', 2], ['bottom', 4], ['end', 8], ['diagonalDown', 16], ['diagonalUp', 32]] as const;
const setBorder = (props: Mutable<{ readonly borders?: TableBorders }>, side: keyof TableBorders, line: BorderLine | undefined): void => {
  const { [side]: _, ...others } = props.borders ?? {}, borders = line ? { ...others, [side]: line } : others;
  if (Object.keys(borders).length) props.borders = borders;
  else delete props.borders;
};
// A cell without a line is said with ones in all bits (NilBrc). Zeros say nothing: it is as the table has it. `typeAt`: where
// the kind of line stands.
const borders = (read: (value: Reader) => BorderLine, typeAt: number): Codec<RawRow> => stretch((cell, value) => {
  const sides = value.u8(), { at } = value, kind = value.skip(typeAt).u8();
  value.at = at;
  const line = kind ? read(value) : undefined;
  for (const [side, bit] of SIDES) if (sides & bit) setBorder(cell, side, line);
});

const setMargins = (props: Mutable<{ readonly margins?: CellMargins }>, value: Reader): void => {
  const sides = value.u8(), width = readWidth(value);
  if (typeof width !== 'number') return;
  props.margins = { ...props.margins, ...Object.fromEntries(SIDES.slice(0, 4).filter(([, bit]) => sides & bit).map(([side]) => [side, width])) };
};

const tableMargins: Codec<RawRow> = {
  read(value, { table }) {
    const own: Mutable<{ readonly margins?: CellMargins }> = { ...(table.cellMargins && { margins: table.cellMargins }) };
    setMargins(own, value.skip(2));
    if (own.margins) table.cellMargins = own.margins;
  },
};

// Shading by cells: the first, the second or the third 22 of them. `raw`: from a time that has table styles, where nothing
// said is left to the style.
const shadings = (first: number, read: (value: Reader) => Shading | undefined, raw = false): Codec<RawRow> => ({
  read(value, row) {
    if (raw) row.hasShadingOfStyle = true;
    else if (row.hasShadingOfStyle) return;
    for (let i = first; value.left > 1 && i < row.cells.length; i++) {
      const shading = read(value), cell = row.cells[i]!;
      if (shading && (raw ? row.table.style : true) && (raw || !isPlain(shading))) cell.shading = shading;
      else if (shading && !isPlain(shading)) cell.shading = shading;
      else delete cell.shading;
    }
  },
});

// The colors of one side of every cell: a newer addition to the borders of TDefTable.
const colors = (side: 'top' | 'start' | 'bottom' | 'end'): Codec<RawRow> => ({
  read(value, { cells }) {
    for (const cell of cells) {
      if (value.left < 4) return;
      const { at } = value, isNone = value.bytes(4).every((byte) => byte === 255), line = cell.borders?.[side];
      value.at = at;
      const color = readColor(value);
      if (line && line.style !== 'none' && !isNone) setBorder(cell, side, { ...line, color });
    }
  },
});

const MERGES = [undefined, 'continue', undefined, 'start'] as const, ALIGNS = choice({ 0: 'top', 1: 'center', 2: 'bottom' });

const defineCells: Codec<RawRow> = {
  read(value, row) {
    const count = value.u8();
    row.edges = value.list(count + 1, 2, (reader) => reader.i16());
    row.cells.length = 0;
    delete row.left;
    for (let i = 0; i < count; i++) {
      const cell = newCell();
      row.cells.push(cell);
      if (value.left < 20) continue;
      const bits = value.u16(), width = value.i16(), unit = (bits >> 9) & 7, join = bits & 3;
      if (join === 1) cell.joined = true;
      const direction = TEXT_FLOWS.read((bits >> 2) & 7), merge = MERGES[(bits >> 5) & 3], align = ALIGNS.read((bits >> 7) & 3);
      if (direction && direction !== 'horizontal') cell.direction = direction;
      if (merge) cell.merge = merge;
      if (align && align !== 'top') cell.verticalAlign = align;
      if (unit === AUTO) cell.width = 'auto';
      else if (unit === PERCENT) cell.width = { percent: width / 5000 };
      else if (unit === TWIPS) cell.width = width / 20;
      if (bits & 0x1000) cell.fitText = true;
      if (bits & 0x2000) cell.noWrap = true;
      if (bits & 0x4000) cell.hideMark = true;
      for (const [side] of SIDES.slice(0, 4)) {
        const { at } = value, says = value.u32();
        value.at = at;
        const line = readBorder80(value);
        if (says) setBorder(cell, side, line); // all zero: the table's
      }
    }
  },
};

const insertCells: Codec<RawRow> = {
  read(value, row) {
    const at = value.u8(), count = value.u8(), width = value.i16();
    if (at + count > MAX_CELLS) return;
    while (row.cells.length < at) {
      row.cells.push(newCell());
      row.edges.push(row.edges.at(-1)!);
    }
    row.cells.splice(at, 0, ...Array.from({ length: count }, newCell));
    const from = row.edges[at]!;
    row.edges = [...row.edges.slice(0, at + 1), ...Array.from({ length: count }, (_, i) => from + (i + 1) * width), ...row.edges.slice(at + 1).map((edge) => edge + count * width)];
  },
};

const deleteCells: Codec<RawRow> = {
  read(value, row) {
    const first = value.u8(), end = Math.min(value.u8(), row.cells.length);
    if (first >= end) return;
    row.cells.splice(first, end - first);
    const gone = row.edges[end]! - row.edges[first]!;
    row.edges = [...row.edges.slice(0, first + 1), ...row.edges.slice(end + 1).map((edge) => edge - gone)];
  },
};

const setWidth: Codec<RawRow> = {
  read(value, row) {
    const first = value.u8(), end = Math.min(value.u8(), row.cells.length), width = value.i16();
    for (let i = first; i < end; i++) {
      const more = width - (row.edges[i + 1]! - row.edges[i]!);
      for (let j = i + 1; j < row.edges.length; j++) row.edges[j]! += more;
    }
  },
};

// ---- the table ----

const LOOK = [['firstRow', 0x20], ['lastRow', 0x40], ['firstColumn', 0x80], ['lastColumn', 0x100]] as const, NO_ROW_BANDS = 0x200, NO_COLUMN_BANDS = 0x400;
const look: Codec<TableProps> = property('look', (value) => {
  const bits = value.skip(2).u16();
  return {
    ...Object.fromEntries(LOOK.map(([name, bit]) => [name, (bits & bit) !== 0])),
    bandedRows: !(bits & NO_ROW_BANDS), bandedColumns: !(bits & NO_COLUMN_BANDS),
  };
}, (value) => {
  const bits = LOOK.reduce((sum, [name, bit]) => sum | (value[name] ? bit : 0), (value.bandedRows ? 0 : NO_ROW_BANDS) | (value.bandedColumns ? 0 : NO_COLUMN_BANDS));
  return [0, 0, ...u16(bits)];
});

const TABLE_SIDES = ['top', 'start', 'bottom', 'end', 'insideHorizontal', 'insideVertical'] as const;
const tableBorders = (read: (value: Reader) => BorderLine): Codec<TableProps> => property('borders', (value): TableBorders =>
  Object.fromEntries(TABLE_SIDES.map((side) => [side, read(value)])));

const ALIGNMENTS = choice<NonNullable<TableProps['align']>>({ 0: 'start', 1: 'center', 2: 'end' });
const alignment = (isLogical: boolean): Codec<RawRow> => ({
  read(value, row) {
    if (row.isLogical && !isLogical) return;
    row.isLogical = isLogical;
    const align = ALIGNMENTS.read(value.u16());
    if (align) row.table.align = align;
  },
  write: ({ table: { align } }) => (align === undefined ? undefined : u16(ALIGNMENTS.write(align) ?? 0)),
});

const twips = (key: 'gap' | 'left' | 'x' | 'y'): Codec<RawRow> => property<RawRow, typeof key>(key, (value) => value.i16(), (distance) => i16(distance));

const fromText = (side: keyof CellMargins): Codec<TableProps> => ({
  read(value, table) {
    const distance = value.i16() / 20;
    if (distance) table.floating = { ...table.floating, margin: { ...table.floating?.margin, [side]: distance } };
  },
  write({ floating }) {
    const distance = floating?.margin?.[side];
    return distance === undefined ? undefined : i16(Math.max(0, distance * 20));
  },
});

// How many rows or columns follow each other in the same look: none, or up to three.
const MOST_IN_BAND = 3;
const bands = (size: number, context: WriteContext): readonly number[] | undefined => {
  if (size > MOST_IN_BAND) context.lost('Bands of more than three rows or columns');
  return size > 0 ? [Math.min(MOST_IN_BAND, size)] : undefined;
};

// In a style, for the cells that a condition is about.
const styleBorder = (side: keyof TableBorders): Codec<CellProps> => ({
  read(value, cell) { setBorder(cell, side, readBorder(value)); },
  write({ borders: lines }, context) { return lines?.[side] && writeBorder(lines[side], context); },
});

const CANT_SPLIT = flag<RowProps>('cantSplit');

export const ROW: Codecs<RawRow> = codecs<RawRow>(
  [0x563a, part('table', property('style', (value, context) => context.styles[value.u16()], (id, context) => {
    const istd = context.style(id, 'table');
    return istd === undefined ? undefined : u16(istd);
  }))],
  [0x5400, alignment(false)],
  [0x548a, alignment(true)],
  [0x9601, twips('left')],
  [0x9602, twips('gap')],
  // Newer versions say this one of all rows with merged cells, and do not heed it.
  [0x3403, part('row', { ...CANT_SPLIT, read: (value, row, context) => { if (context.isBefore2002) CANT_SPLIT.read(value, row, context); } })],
  [0x3466, part('row', CANT_SPLIT)],
  [0x3404, part('row', flag('header'))],
  [0x9407, part('row', property('height', (value) => {
    const height = value.i16() / 20;
    return height ? { points: Math.abs(height), rule: height < 0 ? 'exactly' as const : 'atLeast' as const } : undefined;
  }, ({ points, rule }) => i16((rule === 'exactly' ? -points : points) * 20)))],
  [0x740a, part('table', look)],
  [0x560b, part('table', property('rtl', (value) => value.u16() !== 0, (rtl) => [rtl ? 1 : 0, 0]))],
  [0x5664, part('table', property('rtl', (value) => value.u16() !== 0, (rtl) => [rtl ? 1 : 0, 0]))],
  [0xd605, part('table', tableBorders(readBorder80))],
  [0xd613, part('table', { ...tableBorders(readBorder), write: ({ borders: lines }, context) => lines && TABLE_SIDES.flatMap((side) => writeBorder(lines[side] ?? NO_BORDER, context)) })],
  [0xf614, part('table', property('width', readWidth, (width) => writeWidth(width)))],
  [0x3615, part('table', property('layout', (value) => (value.u8() ? 'auto' : 'fixed'), (layout) => [layout === 'fixed' ? 0 : 1]))],
  [0xf617, part('row', property('widthBefore', readWidth, (width) => writeWidth(width)))],
  [0xf618, part('row', property('widthAfter', readWidth, (width) => writeWidth(width)))],
  [0xf661, part('table', property('indent', (value) => { const width = readWidth(value); return typeof width === 'number' ? width : undefined; }, (indent) => writeWidth(indent, -LONGEST)))],
  [0x360d, property('anchors', (value) => value.u8(), (anchors) => [anchors])],
  [0x940e, twips('x')],
  [0x940f, twips('y')],
  [0x9410, part('table', fromText('start'))],
  [0x9411, part('table', fromText('top'))],
  [0x941e, part('table', fromText('end'))],
  [0x941f, part('table', fromText('bottom'))],
  [0x3465, part('table', {
    read(value, table) { if (value.u8()) table.floating = { ...table.floating, overlap: false }; },
    write: ({ floating }) => (floating?.overlap === false ? [1] : undefined),
  })],
  [0xd608, defineCells],
  [0x7621, insertCells],
  [0x5622, deleteCells],
  [0x7623, setWidth],
  [0x5624, stretch((cell, _, index) => { if (index) cell.joined = true; })],
  [0x5625, stretch((cell) => { delete cell.joined; })],
  [0xd61a, colors('top')],
  [0xd61b, colors('start')],
  [0xd61c, colors('bottom')],
  [0xd61d, colors('end')],
  [0xd662, {
    // The kinds of line that TDefTable has no numbers for.
    read(value, { cells }) {
      for (const cell of cells) {
        for (const [side] of SIDES.slice(0, 4)) {
          if (!value.left) return;
          const style = lineOfType(value.u8()), line = cell.borders?.[side];
          if (style && style !== 'none' && line && line.style !== 'none') setBorder(cell, side, { ...line, style });
        }
      }
    },
  }],
  [0xd620, borders(readBorder80, 1)],
  [0xd62f, borders(readBorder, 5)],
  [0x7629, stretch((cell, value) => {
    const direction = TEXT_FLOWS.read(value.u16());
    if (direction && direction !== 'horizontal') cell.direction = direction;
    else delete cell.direction;
  })],
  [0xd62b, {
    read(value, { cells }) {
      const cell = cells[value.u8()], merge = MERGES[value.u8() & 3];
      if (cell && merge) cell.merge = merge;
      else if (cell) delete cell.merge;
    },
  }],
  [0xd62c, stretch((cell, value) => { const align = ALIGNS.read(value.u8()); if (align) cell.verticalAlign = align; })],
  [0xd62d, stretch((cell, value) => { const shading = readShading(value); if (shading && !isPlain(shading)) cell.shading = shading; })],
  [0xd62e, stretch((cell, value, index) => { const shading = readShading(value); if (index % 2 === 0 && shading && !isPlain(shading)) cell.shading = shading; })],
  [0xd670, shadings(0, readShading, true)],
  [0xd671, shadings(22, readShading, true)],
  [0xd672, shadings(44, readShading, true)],
  [0xd609, shadings(0, readShading80)],
  [0xd612, shadings(0, readShading)],
  [0xd616, shadings(22, readShading)],
  [0xd60c, shadings(44, readShading)],
  [0xd632, stretch((cell, value) => setMargins(cell, value))],
  [0xd633, part('table', {
    read(value, table) {
      const spacing = readWidth(value.skip(3));
      if (typeof spacing === 'number' && spacing) table.cellSpacing = spacing;
    },
    write: ({ cellSpacing }) => (cellSpacing === undefined ? undefined : [0, 1, 15, ...writeWidth(cellSpacing)]),
  })],
  [0xd634, tableMargins],
  [0xd635, stretch((cell, value) => { const width = readWidth(value); if (width !== undefined) cell.width = width; })],
  [0xf636, stretch((cell, value) => { cell.fitText = value.u8() !== 0; })],
  [0xd639, stretch((cell, value) => { cell.noWrap = value.u8() !== 0; })],
  [0xd642, stretch((cell, value) => { cell.hideMark = value.u8() !== 0; })],
  [0x7469, property('nesting', (value) => value.u32())],
  // From here on in table styles only.
  [0xd660, part('table', property('shading', readShading, writeShading))],
  [0xd63e, { read(value, { cell }) { setMargins(cell, value.skip(2)); } }],
  [0xd687, part('cell', property('shading', readShading, writeShading))],
  [0x347c, part('cell', oneOf('verticalAlign', ALIGNS))],
  [0x347d, part('cell', flag('noWrap'))],
  [0x3488, part('table', property('rowBandSize', (value) => value.u8(), bands))],
  [0x3489, part('table', property('columnBandSize', (value) => value.u8(), bands))],
  [0xd47f, part('cell', styleBorder('top'))],
  [0xd680, part('cell', styleBorder('bottom'))],
  [0xd681, part('cell', styleBorder('start'))],
  [0xd682, part('cell', styleBorder('end'))],
  [0xd683, part('cell', styleBorder('insideHorizontal'))],
  [0xd684, part('cell', styleBorder('insideVertical'))],
  [0xd685, part('cell', styleBorder('diagonalDown'))],
  [0xd686, part('cell', styleBorder('diagonalUp'))],
);

export const TABLE_WALL = 0x3668, TABLE_CHANGE = 0xd667;

export function readRow(prls: readonly Prl[], context: ReadContext): RawRow {
  const { change, before } = changesOf(prls, TABLE_WALL, [TABLE_CHANGE]), row = newRow();
  applyPrls(prls, ROW, row, context);
  const formatChange = change && readChange(change, context);
  if (formatChange) {
    const old = newRow();
    applyPrls(before, ROW, old, context);
    row.table.formatChange = { ...formatChange, before: old.table };
  }
  return row;
}
