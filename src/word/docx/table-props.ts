// Properties of tables, rows and cells: w:tblPr, w:trPr and w:tcPr (§17.4.60, 17.4.82, 17.4.70).
import { fromTwips } from '../../core/units.ts';
import { child, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CellMargins, CellProps, RowProps, TableBorders, TableProps } from '../model.ts';
import {
  flag, ignored, optionalOn, property, readProps, text, value, word, words, writeProps, type Codec, type Codecs, type Mutable,
} from './codec.ts';
import { keepRaw, type ReadContext, type WriteContext } from './context.ts';
import { FRAME_ALIGN_X, FRAME_ALIGN_Y, FRAME_ANCHORS_X, FRAME_ANCHORS_Y, HEIGHT_RULES, frameDistance, frameOffset, readConditional, readFramePosition, writeConditional } from './paragraph.ts';
import { TEXT_DIRECTIONS, VERTICAL_ALIGNMENTS } from './section.ts';
import {
  columns, formatChange, integer, measure, readBorder, readRevision, readShading, readWidth, revisionAttributes, toMeasure, writeBorder, writeShading, writeWidth,
} from './values.ts';

// ---- what tables and cells share ----

const BORDERS = [
  ['top', 'w:top'], ['start', 'w:left', 'w:start'], ['bottom', 'w:bottom'], ['end', 'w:right', 'w:end'],
  ['insideHorizontal', 'w:insideH'], ['insideVertical', 'w:insideV'], ['diagonalDown', 'w:tl2br'], ['diagonalUp', 'w:tr2bl'],
] as const satisfies readonly (readonly [keyof TableBorders, string, string?])[];

const borders = <P extends { readonly borders?: TableBorders }>(): Codec<P> => property<P, 'borders'>('borders', (element) => {
  const result: Mutable<TableBorders> = {};
  for (const [side, name, strict] of BORDERS) {
    const line = child(element, name) ?? (strict && child(element, strict));
    if (line) result[side] = readBorder(line);
  }
  return Object.keys(result).length ? result : undefined;
}, (lines, name, context) => xml(name, null, BORDERS.map(([side, line]) => writeBorder(lines[side], line, context, 'nil'))));

const SIDES = [['top', 'w:top'], ['start', 'w:left', 'w:start'], ['bottom', 'w:bottom'], ['end', 'w:right', 'w:end']] as const satisfies readonly (readonly [keyof CellMargins, string, string?])[];

function readMargins(element: XmlElement): CellMargins | undefined {
  const result: Mutable<CellMargins> = {};
  for (const [side, name, strict] of SIDES) {
    const width = child(element, name) ?? (strict && child(element, strict)), points = width && readWidth(width);
    if (typeof points === 'number') result[side] = points;
  }
  return Object.keys(result).length ? result : undefined;
}
const writeMargins = (margins: CellMargins, name: string): XmlElement =>
  xml(name, null, SIDES.map(([side, element]) => margins[side] !== undefined && writeWidth(margins[side], element)));

const points = <P, K extends keyof P>(key: K): Codec<P> => property<P, K>(key, (element) => {
  const width = readWidth(element);
  return typeof width === 'number' ? (width as P[K]) : undefined;
}, (width, name) => writeWidth(width as number, name));

const ALIGNMENTS = words<'start' | 'center' | 'end'>({ left: 'start', start: 'start', center: 'center', right: 'end', end: 'end', both: 'start' });

// ---- tables ----

const LOOK = [['firstRow', 0x20], ['lastRow', 0x40], ['firstColumn', 0x80], ['lastColumn', 0x100]] as const;
const NO_ROW_BANDS = 0x200, NO_COLUMN_BANDS = 0x400;
const look = property<TableProps, 'look'>('look', ({ attributes: a }) => {
  const bits = Number.parseInt(a['w:val'] ?? '', 16) || 0;
  const is = (name: string, bit: number): boolean => optionalOn(a[`w:${name}`]) ?? (bits & bit) !== 0;
  return {
    ...Object.fromEntries(LOOK.map(([name, bit]) => [name, is(name, bit)])),
    bandedRows: !is('noHBand', NO_ROW_BANDS),
    bandedColumns: !is('noVBand', NO_COLUMN_BANDS),
  };
}, (look, name) => {
  let bits = 0;
  for (const [part, bit] of LOOK) if (look[part]) bits |= bit;
  if (!look.bandedRows) bits |= NO_ROW_BANDS;
  if (!look.bandedColumns) bits |= NO_COLUMN_BANDS;
  return xml(name, {
    'w:val': bits.toString(16).toUpperCase().padStart(4, '0'),
    ...Object.fromEntries(LOOK.map(([part]) => [`w:${part}`, look[part] ?? false])),
    'w:noHBand': !look.bandedRows,
    'w:noVBand': !look.bandedColumns,
  });
});

const FROM_TEXT = [['start', 'w:leftFromText'], ['end', 'w:rightFromText'], ['top', 'w:topFromText'], ['bottom', 'w:bottomFromText']] as const;
const floating: Codec<TableProps> = {
  read({ attributes: a }, props) {
    // Word ignores an empty position and the all-zero position at the column and
    // page or margin. A one here means an actual zero offset ([MS-OI29500] 2.1.162).
    const x = readFramePosition(a['w:horzAnchor'], a['w:tblpXSpec'], a['w:tblpX'], FRAME_ANCHORS_X, FRAME_ALIGN_X, 'column');
    const y = readFramePosition(a['w:vertAnchor'], a['w:tblpYSpec'], a['w:tblpY'], FRAME_ANCHORS_Y, FRAME_ALIGN_Y, 'margin') ?? { relativeTo: 'margin' };
    if ((!x || x.relativeTo === 'column') && y.relativeTo !== 'paragraph' && !x?.align && !y.align && !x?.offset && !y.offset) return;
    const margin: Mutable<CellMargins> = {};
    for (const [side, name] of FROM_TEXT) {
      const distance = measure(a[name]);
      if (distance !== undefined) margin[side] = distance;
    }
    props.floating = { ...props.floating, ...(x && { x: frameOffset(x) }), y: frameOffset(y), ...(Object.keys(margin).length && { margin }) };
  },
  write({ floating }, name) {
    if (!floating) return undefined;
    const { x, y, margin } = floating;
    const atTop = (!x || x.relativeTo === 'column') && !x?.align && !x?.offset && y && y.relativeTo !== 'paragraph' && !y.align;
    return xml(name, {
      ...Object.fromEntries(FROM_TEXT.map(([side, attribute]) => [attribute, toMeasure(margin?.[side])])),
      'w:vertAnchor': y ? FRAME_ANCHORS_Y.write(y.relativeTo) ?? 'margin' : 'text',
      'w:horzAnchor': x && (FRAME_ANCHORS_X.write(x.relativeTo) ?? 'text'),
      'w:tblpXSpec': FRAME_ALIGN_X.write(x?.align),
      'w:tblpX': frameDistance(x?.offset),
      'w:tblpYSpec': FRAME_ALIGN_Y.write(y?.align),
      'w:tblpY': frameDistance(y?.offset ?? (atTop ? 0 : undefined)),
    });
  },
};
// Whether other floating tables may lie over it: only said of tables that float.
const overlap: Codec<TableProps> = {
  read(element, props) {
    if (props.floating && element.attributes['w:val'] === 'never') props.floating = { ...props.floating, overlap: false };
  },
  write: ({ floating }, name) => (floating?.overlap === false ? xml(name, { 'w:val': 'never' }) : undefined),
};

const TABLE: Codecs<TableProps> = {
  'w:tblStyle': text('style'),
  'w:tblpPr': floating,
  'w:tblOverlap': overlap,
  'w:bidiVisual': flag('rtl'),
  'w:tblStyleRowBandSize': value('rowBandSize', integer, Number),
  'w:tblStyleColBandSize': value('columnBandSize', integer, Number),
  'w:tblW': property('width', readWidth, writeWidth),
  'w:jc': word('align', ALIGNMENTS),
  'w:tblCellSpacing': points('cellSpacing'),
  'w:tblInd': points('indent'),
  'w:tblBorders': borders(),
  'w:shd': property('shading', readShading, writeShading),
  'w:tblLayout': property('layout', (element) => (element.attributes['w:type'] === 'fixed' ? 'fixed' : 'auto'), (layout, name) => xml(name, { 'w:type': layout === 'fixed' ? 'fixed' : 'autofit' })),
  'w:tblCellMar': property('cellMargins', readMargins, writeMargins),
  'w:tblLook': look,
  'w:tblCaption': text('title'),
  'w:tblDescription': text('description'),
  '*': null,
  'w:tblPrChange': formatChange((element, context) => readTableProps(element, context), (before, context) => writeTableProps(before, context), 'w:tblPr'),
};

// In notes, comments and text boxes the position is kept in the file but has
// no bearing on the table ([MS-OI29500] 2.1.162).
const INLINE_TABLE: Codecs<TableProps> = {
  ...TABLE,
  'w:tblpPr': {
    read({ name, attributes: a }, props, context) {
      // Some exporters leave empty alignment attributes beside numeric offsets (tblppr-shape.docx).
      const position = xml(name, { ...a, 'w:tblpXSpec': a['w:tblpXSpec'] || undefined, 'w:tblpYSpec': a['w:tblpYSpec'] || undefined });
      props.extra = (props.extra ?? '') + keepRaw(position, context);
    },
    write: () => undefined,
  },
  'w:tblOverlap': null,
};
export const readTableProps = (element: XmlElement | undefined, context: ReadContext, inline = false): TableProps =>
  readProps(element, inline ? INLINE_TABLE : TABLE, context);
export const writeTableProps = (props: TableProps, context: WriteContext, name = 'w:tblPr'): XmlElement | undefined => writeProps(name, props, TABLE, context);

// ---- rows ----

const revision = <P extends { readonly inserted?: RowProps['inserted']; readonly deleted?: RowProps['deleted'] }>(kind: 'inserted' | 'deleted'): Codec<P> =>
  property<P, 'inserted' | 'deleted'>(kind, readRevision, (value, name, context) => xml(name, revisionAttributes(value!, context)));

const ROW: Codecs<RowProps> = {
  'w:cnfStyle': property('conditional', readConditional, writeConditional),
  'w:divId': null,
  'w:gridBefore': value('columnsBefore', columns, Number),
  'w:gridAfter': value('columnsAfter', columns, Number),
  'w:wBefore': property('widthBefore', readWidth, writeWidth),
  'w:wAfter': property('widthAfter', readWidth, writeWidth),
  'w:cantSplit': flag('cantSplit'),
  'w:trHeight': property('height', ({ attributes: a }) => {
    const height = measure(a['w:val']);
    return height === undefined || a['w:hRule'] === 'auto' ? undefined : { points: height, rule: HEIGHT_RULES.read(a['w:hRule']) ?? 'atLeast' };
  }, ({ points, rule }, name) => xml(name, { 'w:val': fromTwips(points), 'w:hRule': rule === 'exactly' ? 'exact' : undefined })),
  'w:tblHeader': flag('header'),
  'w:tblCellSpacing': points('cellSpacing'),
  'w:jc': word('align', ALIGNMENTS),
  'w:hidden': flag('hidden'),
  '*': null,
  'w:ins': revision('inserted'),
  'w:del': revision('deleted'),
  'w:trPrChange': formatChange((element, context) => readRowProps(element, context), (before, context) => writeRowProps(before, context), 'w:trPr'),
};

export const readRowProps = (element: XmlElement | undefined, context: ReadContext): RowProps => readProps(element, ROW, context);
export const writeRowProps = (props: RowProps, context: WriteContext): XmlElement | undefined => writeProps('w:trPr', props, ROW, context);

// ---- cells ----

const CELL: Codecs<CellProps> = {
  'w:cnfStyle': property('conditional', readConditional, writeConditional),
  'w:tcW': property('width', readWidth, writeWidth),
  'w:gridSpan': value('span', (span) => { const count = columns(span) ?? 1; return count > 1 ? count : undefined; }, Number),
  'w:hMerge': ignored as Codec<CellProps>, // made one cell with a span when the row is read
  'w:vMerge': property('merge', (element) => (element.attributes['w:val'] === 'restart' ? 'start' : 'continue'), (merge, name) => xml(name, { 'w:val': merge === 'start' ? 'restart' : undefined })),
  'w:tcBorders': borders(),
  'w:shd': property('shading', readShading, writeShading),
  'w:noWrap': flag('noWrap'),
  'w:tcMar': property('margins', readMargins, writeMargins),
  'w:textDirection': word('direction', TEXT_DIRECTIONS),
  'w:tcFitText': flag('fitText'),
  'w:vAlign': word('verticalAlign', VERTICAL_ALIGNMENTS),
  'w:hideMark': flag('hideMark'),
  'w:headers': null,
  '*': null,
  'w:cellIns': revision('inserted'),
  'w:cellDel': revision('deleted'),
  'w:cellMerge': null,
  'w:tcPrChange': formatChange((element, context) => readCellProps(element, context), (before, context) => writeCellProps(before, context), 'w:tcPr'),
};

export const readCellProps = (element: XmlElement | undefined, context: ReadContext): CellProps => readProps(element, CELL, context);
export const writeCellProps = (props: CellProps, context: WriteContext): XmlElement | undefined => writeProps('w:tcPr', props, CELL, context);

