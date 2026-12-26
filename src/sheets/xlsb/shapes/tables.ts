// The records of tables, and of the small charts in cells.
import { SPARKLINES } from '../../xlsx/sparklines.ts';
import { TOTALS } from '../../biff/rules.ts';
import { escape, isYes, unescape } from '../../xlsx/fields.ts';
import {
  bits, color, count, custom, f64, flags, formulaOf, getAttribute, header, ifAny, NONE, nullable, range, readNullable, readParsed,
  setAttribute, skip, text, u16, u32, word, writeNullable, writeParsed,
  writeText, type BitField, type Field,
} from '../fields.ts';
import { many, one, type Shape } from '../tree.ts';

const look = (name: string): Field => u32(name, { none: NONE });
const looks = (...names: readonly string[]): readonly Field[] => names.map(look);
const names = (...list: readonly string[]): readonly Field[] => list.map(nullable);

const TABLE: readonly Field[] = [
  range(), word('u32', 'tableType', ['worksheet', undefined, 'xml', 'queryTable'], 'worksheet'), u32('id'),
  u32('headerRowCount', { usual: 1 }), u32('totalsRowCount', { usual: 0 }),
  flags(4, '+totalsRowShown', 1, 'insertRow', 'insertRowShift', 'published'),
  ...looks('headerRowDxfId', 'dataDxfId', 'totalsRowDxfId', 'tableBorderDxfId', 'headerRowBorderDxfId', 'totalsRowBorderDxfId'),
  u32('connectionId', { usual: 0 }),
  ...names('name', 'displayName', 'comment', 'headerRowCellStyle', 'dataCellStyle', 'totalsRowCellStyle'),
];

// The name a column has in the sheet, which is the second one here. The first is that of the data it comes from.
const COLUMN_NAME: Field = custom(
  (reader, to) => {
    const unique = readNullable(reader), name = reader.left ? readNullable(reader) : undefined;
    if (unique !== undefined && name !== undefined) setAttribute(to, 'uniqueName', escape(unique));
    setAttribute(to, 'name', escape(name ?? unique ?? ''));
  },
  (out, from) => {
    const unique = getAttribute(from, 'uniqueName');
    writeText(writeNullable(out, unique === undefined ? undefined : unescape(unique)),
      unescape(getAttribute(from, 'name') ?? ''));
  },
);

const COLUMN_FORMULA: Field = custom(
  (reader, { element }, book) => {
    if (reader.u8() & 2) element.attributes['array'] = '1';
    element.children.push(escape(readParsed(reader, book)));
  },
  (out, { element }, book) => writeParsed(out.u8(isYes(element.attributes['array']) ? 2 : 0), formulaOf(element), book),
);

const XML_TYPES = [
  undefined, 'string', 'normalizedString', 'token', 'byte', 'unsignedByte', 'base64Binary', 'hexBinary', 'integer',
  'positiveInteger', 'negativeInteger', 'nonPositiveInteger', 'nonNegativeInteger',
  'int', 'unsignedInt', 'long', 'unsignedLong', 'short', 'unsignedShort', 'decimal', 'float', 'double', 'boolean', 'time',
  'dateTime', 'duration', 'date', 'gMonth', 'gYear', 'gYearMonth',
  'gDay', 'gMonthDay', 'Name', 'QName', 'NCName', 'anyURI', 'language', 'ID', 'IDREF', 'IDREFS', 'ENTITY', 'ENTITIES', 'NOTATION',
  'NMTOKEN', 'NMTOKENS', 'anyType',
];
const TEXTS = '{504A1905-F514-4f6f-8877-14C23A59335A}';

// How a table or a pivot table looks.
export const styleChoice = (name: string, inside?: string): Shape =>
  one(513, name,
    [
      flags(2, 'showFirstColumn', 'showLastColumn', 'showRowStripes', 'showColumnStripes', 'showRowHeaders', 'showColHeaders'),
      nullable('name'),
    ], inside === undefined ? {} : { inside });

export const TABLE_SHAPES: readonly Shape[] = [
  many(343, 344, 'x:table', TABLE),
  many(345, 346, 'x:tableColumns', [count('x:tableColumn')]),
  many(347, 348, 'x:tableColumn', [
    u32('id'), word('u32', 'totalsRowFunction', TOTALS, 'none'), ...looks('headerRowDxfId', 'dataDxfId', 'totalsRowDxfId'),
    u32('queryTableFieldId', { usual: 0 }), COLUMN_NAME,
    ...names('totalsRowLabel', 'headerRowCellStyle', 'dataCellStyle', 'totalsRowCellStyle'),
  ]),
  one(351, 'x:calculatedColumnFormula', [COLUMN_FORMULA]),
  one(352, 'x:totalsRowFormula', [COLUMN_FORMULA]),
  many(349, 350, 'x:xmlColumnPr',
    [u32('mapId'), flags(4, 1, 'denormalized'), word('u32', 'xmlDataType', XML_TYPES), nullable('xpath')]),
  styleChoice('x:tableStyleInfo'),
  one(1111, 'x14:table', [skip(4), nullable('altText'), nullable('altTextSummary')], { uri: TEXTS }),
  // Cells that are bound to a place in XML, each as a table of one cell
  many(341, 342, 'x:singleXmlCells'),
];

// The query that fills a table or a range.
const SORT_AND_FILTER: BitField = { // the same as of the rest of the layout, each for itself
  bits: 2, read() {}, write: (from) => (isYes(getAttribute(from, 'preserveSortFilterLayout') ?? '1') ? 3 : 0),
};
export const QUERY_SHAPES: readonly Shape[] = [
  many(447, 448, 'x:queryTable', [
    flags(4, '+headers', 'rowNumbers', 'disableRefresh', '+backgroundRefresh', 'firstBackgroundRefresh', 'refreshOnLoad',
      [2, 'growShrinkType', ['insertClear', 'insertDelete', 'overwriteClear'], 'insertDelete'], 'fillFormulas', [1, 'removeDataOnSave', ['1', '0'], '0'], 'disableEdit',
      '+preserveFormatting', '+adjustColumnWidth', 'intermediate', 'applyNumberFormats', 'applyFontFormats', 'applyAlignmentFormats', 'applyBorderFormats',
      'applyPatternFormats', 'applyWidthHeightFormats', '!'), // the last has no meaning, but Excel sets it
    u16('autoFormatId'), u32('connectionId'), text('name'),
  ]),
  many(449, 450, 'x:queryTableRefresh', [
    flags(2, '+preserveSortFilterLayout', SORT_AND_FILTER, 'fieldIdWrapped', '+headersInLastRefresh', bits(5, 'minimumVersion', 0)),
    u32('nextId'), u16('unboundColumnsLeft', { usual: 0 }), u16('unboundColumnsRight', { usual: 0 }),
  ]),
  many(455, 456, 'x:queryTableFields', [count('x:queryTableField')]),
  many(457, 458, 'x:queryTableField', [
    flags(4, '-dataBound', 'fillFormulas', 'rowNumbers', 'clipped', '?name'), u32('id'), u32('tableColumnId', { usual: 0 }), ifAny('name', text('name')),
  ]),
  many(451, 452, 'x:queryTableDeletedFields', [count('x:deletedField')]),
  many(453, 454, 'x:deletedField', [text('name')]),
];

// ---- sparklines ----

const COLORS = ['Series', 'Negative', 'Axis', 'Markers', 'First', 'Last', 'High', 'Low'].map((part) => color(`x14:color${part}`));
// Whether an end of the axis is each sparkline's own, the same for all, or a number that is given.
const LIMITS = ['maxAxisType', 'minAxisType'] as const;
const LIMIT_BITS: BitField = {
  bits: 4,                                 // each its own: maximum, minimum; the same for all: maximum, minimum
  read(value, to) {
    LIMITS.forEach((name, i) => {
      if (!((value >> i) & 1)) setAttribute(to, name, (value >> (i + 2)) & 1 ? 'group' : 'custom');
    });
  },
  write: (from) => LIMITS.reduce((value, name, i) => {
    const type = getAttribute(from, name) ?? 'individual';
    return value | (type === 'individual' ? 1 << i : type === 'group' ? 4 << i : 0);
  }, 0),
};
const LIMIT_VALUES: Field = custom(
  (reader, to) => { for (const [name, type] of [['manualMax', 'maxAxisType'], ['manualMin', 'minAxisType']] as const) {
    const value = reader.f64();
    if (getAttribute(to, type) === 'custom') setAttribute(to, name, String(value));
  } },
  (out, from) => { for (const name of ['manualMax', 'manualMin']) out.f64(Number(getAttribute(from, name) ?? 0) || 0); },
);

export const SPARKLINE_SHAPES: readonly Shape[] = [
  many(1058, 1059, 'x14:sparklineGroups', [skip(4)], { uri: SPARKLINES }),
  many(1041, 1042, 'x14:sparklineGroup', [
    header({ formulas: ['xm:f'] }),
    flags(2, 'dateAxis', [2, 'displayEmptyCellsAs', ['zero', 'gap', 'span']], 'markers', 'high', 'low', 'first', 'last',
      'negative', 'displayXAxis', 'displayHidden', LIMIT_BITS, 'rightToLeft'),
    ...COLORS, LIMIT_VALUES, f64('lineWeight', { usual: 0.75 }), word('u32', 'type', ['line', 'column', 'stacked'], 'line'),
  ]),
  many(1056, 1057, 'x14:sparklines', [skip(4)]),
  one(1043, 'x14:sparkline', [header({ ranges: 'xm:sqref', formulas: ['xm:f'] })]),
];
