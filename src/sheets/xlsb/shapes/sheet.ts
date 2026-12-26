// The records of sheets of all kinds, but for their cells: ../cells.ts.
import { cellName, parseCell, parseRange } from '../../refs.ts';
import { escape, unescape } from '../../xlsx/fields.ts';
import {
  cell, childText, color, count, custom, f64, flags, getAttribute, guid, header, hex16, i32, iso, NONE, range, ranges, readParsed,
  readRange, rel, setAttribute, skip, text, u16, u32, u8, word,
  writeParsed, writeRange, yes, type BitField, type Field,
} from '../fields.ts';
import { many, one, type Shape } from '../tree.ts';
import { SINCE_2013 } from './slicers.ts';
import { STATES } from './workbook.ts';

const PANES = ['bottomRight', 'topRight', 'bottomLeft', 'topLeft'] as const;
const LEVELS = ['0', '1', '2', '3', '4', '5', '6', '7'] as const;
export const EXTENSION = {
  slicers: '{A8765BA9-456A-4dab-B4F3-ACF838C121DE}', tableSlicers: '{3A4CF648-6AED-40f4-86FF-DC5316D8AED3}',
  timelines: '{7E03D99C-DC04-49d9-9315-930204A7B6E9}',
  ignored: '{01252117-D84E-4E92-8308-4BE1C098FCBB}',
};

// What may be done although the sheet is protected. The attributes say what may not.
const LOCKS: readonly Field[] = [
  yes('u32', 'sheet'), yes('u32', 'objects', false, true), yes('u32', 'scenarios', false, true),
  ...[
    'formatCells', 'formatColumns', 'formatRows', 'insertColumns', 'insertRows', 'insertHyperlinks', 'deleteColumns',
    'deleteRows',
  ].map((name) => yes('u32', name, true, true)),
  yes('u32', 'selectLockedCells', false, true),
  ...['sort', 'autoFilter', 'pivotTables'].map((name) => yes('u32', name, true, true)),
  yes('u32', 'selectUnlockedCells', false, true),
];
// Who may change a range without its password: bytes in a form of their own here, text there.
const NOBODY: Field = custom((reader) => { reader.skip(Math.min(reader.u32(), reader.left)); }, (out) => { out.u32(0); });

// ---- pages ----

// Two bits each: which way up, and whether that is known; whether notes are printed, and where.
const orientation: BitField = {
  bits: 1, read: (value, to) => setAttribute(to, 'orientation', value ? 'landscape' : 'portrait'),
  write: (from) => (getAttribute(from, 'orientation') === 'landscape' ? 1 : 0),
};
const noOrientation: BitField = {
  bits: 1, read: (value, { element }) => { if (value) delete element.attributes['orientation']; },
  write: (from) => (/^(?:portrait|landscape)$/.test(getAttribute(from, 'orientation') ?? '') ? 0 : 1),
};
const notes: BitField = {
  bits: 1, read: (value, to) => { if (value) setAttribute(to, 'cellComments', 'asDisplayed'); },
  write: (from) => (/^(?:asDisplayed|atEnd)$/.test(getAttribute(from, 'cellComments') ?? '') ? 1 : 0),
};
const notesAtEnd: BitField = {
  bits: 1, read: (value, to) => { if (value && getAttribute(to, 'cellComments')) setAttribute(to, 'cellComments', 'atEnd'); },
  write: (from) => (getAttribute(from, 'cellComments') === 'atEnd' ? 1 : 0),
};

export const HEADER_FOOTER = many(479, 480, 'x:headerFooter', [
  flags(2, 'differentOddEven', 'differentFirst', '+scaleWithDoc', '+alignWithMargins'),
  ...['oddHeader', 'oddFooter', 'evenHeader', 'evenFooter', 'firstHeader', 'firstFooter'].map((name) => childText(`x:${name}`)),
]);
const BREAKS = [count('x:brk'), custom((reader) => { reader.u32(); }, (out, { element }) => {
  out.u32(element.children.filter((node) => typeof node === 'object' && 'name' in node && node.attributes['man'] === '1').length);
})];
const PAGE: readonly Shape[] = [
  one(477, 'x:printOptions', [flags(2, 'horizontalCentered', 'verticalCentered', 'headings', 'gridLines')]),
  one(476, 'x:pageMargins', ['left', 'right', 'top', 'bottom', 'header', 'footer'].map((name) => f64(name))),
  one(652, 'x:pageSetup', [
    u32('paperSize', { usual: 1 }), u32('horizontalDpi', { usual: 600 }), u32('verticalDpi', { usual: 600 }),
    u32('copies', { usual: 1 }), u16('firstPageNumber', { usual: 1 }),
    flags(2, orientation, 1, 'blackAndWhite', noOrientation, 'useFirstPageNumber', 'draft'), rel(),
  ], { inside: 'x:chartsheet' }),
  one(478, 'x:pageSetup', [
    u32('paperSize', { usual: 1 }), u32('scale', { usual: 100 }), u32('horizontalDpi', { usual: 600 }),
    u32('verticalDpi', { usual: 600 }), u32('copies', { usual: 1 }),
    i32('firstPageNumber', { usual: 1 }), u32('fitToWidth', { usual: 1 }), u32('fitToHeight', { usual: 1 }),
    flags(2, [1, 'pageOrder', ['downThenOver', 'overThenDown']], orientation, 1, 'blackAndWhite', 'draft', notes, noOrientation,
      'useFirstPageNumber', notesAtEnd,
      [2, 'errors', ['displayed', 'blank', 'dash', 'NA']]),
    rel(),
  ]),
  HEADER_FOOTER,
  many(392, 393, 'x:rowBreaks', BREAKS),
  many(394, 395, 'x:colBreaks', BREAKS),
  one(396, 'x:brk',
    [u32('id', { usual: 0 }), u32('min', { usual: 0 }), u32('max', { usual: 0 }), yes('u32', 'man'), yes('u32', 'pt')]),
];

// ---- views ----

// The first cell that shows in the lower right pane. Files as XML may leave it out: if rows and columns are frozen, it is
// the one behind them.
const PANE_CELL: Field = {
  ...cell('topLeftCell'),
  write: (out, from) => {
    const split = (name: string): number =>
      (/^frozen/.test(getAttribute(from, 'state') ?? '') && Number(getAttribute(from, name))) || 0;
    const place = parseCell(getAttribute(from, 'topLeftCell') ?? ''), row = place?.row ?? split('ySplit');
    const column = place?.column ?? split('xSplit');
    out.u32(row).u32(column);
  },
};

// Frozen without having been split before has both bits, though the specification forbids that. Excel takes the second alone for a split.
const PANE_STATES = ['split', 'frozenSplit', 'frozen', 'frozen'];
const FROZEN: BitField = {
  bits: 2, read: (value, to) => { if (value) setAttribute(to, 'state', PANE_STATES[value]!); },
  write: (from) => Math.max(0, PANE_STATES.lastIndexOf(getAttribute(from, 'state') ?? 'split')),
};

const VIEWS: readonly Shape[] = [
  many(133, 134, 'x:sheetViews'),
  many(139, 140, 'x:sheetViews', [], { inside: 'x:chartsheet' }),
  many(137, 138, 'x:sheetView', [
    flags(2, 'windowProtection', 'showFormulas', '+showGridLines', '+showRowColHeaders', '+showZeros', 'rightToLeft',
      'tabSelected', '+showRuler', '+showOutlineSymbols',
      '+defaultGridColor', '-showWhiteSpace'),
    word('u32', 'view', ['normal', 'pageBreakPreview', 'pageLayout'], 'normal'), cell('topLeftCell', 'A1'),
    u8('colorId', { usual: 64 }), skip(3), u16('zoomScale', { usual: 100 }),
    u16('zoomScaleNormal', { usual: 0 }), u16('zoomScaleSheetLayoutView', { usual: 0 }),
    u16('zoomScalePageLayoutView', { usual: 0 }), u32('workbookViewId'),
  ]),
  many(141, 142, 'x:sheetView', [flags(2, 'tabSelected'), u32('zoomScale', { usual: 100 }), u32('workbookViewId')], {
    inside: 'x:chartsheet',
  }),
  one(151, 'x:pane', [
    f64('xSplit', { usual: 0 }), f64('ySplit', { usual: 0 }), PANE_CELL, word('u32', 'activePane', PANES, 'topLeft'),
    flags(1, FROZEN),
  ]),
  one(152, 'x:selection',
    [word('u32', 'pane', PANES, 'topLeft'), cell('activeCell', 'A1'), u32('activeCellId', { usual: 0 }), ranges()]),
];

const CUSTOM_VIEW = flags(4, 'showPageBreaks', 'showFormulas', '+showGridLines', '+showRowCol', '+outlineSymbols', '+zeroValues',
  2, 1, 1, 'fitToPage', 'printArea', 1,
  'filter', 'showAutoFilter', 2, 1, 1, [2, 'hiddenRows', ['0', '1', '1', '1']], 'hiddenColumns', [2, 'state', STATES], 1,
  'filterUnique',
  [2, 'view', ['normal', 'pageBreakPreview', 'pageLayout']], 1, '+showRuler');

const SHEET_NUMBER = custom((reader) => { reader.skip(4); }, (out, _, { sheet }) => { out.u32(sheet); });
const FIRST_CELL = custom(
  (reader, to) => {
    const { top, left } = readRange(reader);
    if (top || left) setAttribute(to, 'topLeftCell', cellName(top, left));
  },
  (out, from) => {
    writeRange(out, parseRange(getAttribute(from, 'topLeftCell') ?? 'A1') ?? { top: 0, bottom: 0, left: 0, right: 0 });
  },
);

// ---- objects ----

const OLE: Field = custom(
  (reader, to, book) => {
    const aspect = reader.u32(), update = reader.u32(), shape = reader.u32(), bits = reader.u16();
    if (aspect !== 1) setAttribute(to, 'dvAspect', 'DVASPECT_ICON');
    setAttribute(to, 'shapeId', String(shape));
    if (bits & 2) setAttribute(to, 'autoLoad', '1');
    text('progId').read(reader, to, book);
    if (bits & 1) {
      setAttribute(to, 'oleUpdate', update === 3 ? 'OLEUPDATE_ONCALL' : 'OLEUPDATE_ALWAYS');
      const link = readParsed(reader, book);
      if (link) setAttribute(to, 'link', escape(link));
    } else rel().read(reader, to, book);
  },
  (out, from, book) => {
    const link = getAttribute(from, 'link');
    out.u32(getAttribute(from, 'dvAspect') === 'DVASPECT_ICON' ? 4 : 1).u32(link === undefined ? 0
      : getAttribute(from, 'oleUpdate') === 'OLEUPDATE_ONCALL' ? 3 : 1);
    out.u32(Number(getAttribute(from, 'shapeId') ?? 0)).u16((link === undefined ? 0 : 1)
      | (getAttribute(from, 'autoLoad') === '1' ? 2 : 0));
    text('progId').write(out, from, book);
    if (link !== undefined) writeParsed(out, unescape(link), book, undefined, 'R');
    else rel().write(out, from, book);
  },
);

// ---- consolidated data ----

const FUNCTIONS = ['average', 'countNums', 'count', 'max', 'min', 'product', 'stdDev', 'stdDevp', 'sum', 'var', 'varp'] as const;
const DATA_REF: Field = custom(
  (reader, to, book) => {
    const isName = reader.u8() !== 0;
    reader.skip(1);
    if (isName) reader.skip(16);
    else range().read(reader, to, book);
    if (isName) text('name').read(reader, to, book);
    text('sheet').read(reader, to, book);
    rel().read(reader, to, book);
  },
  (out, from, book) => {
    const isName = getAttribute(from, 'name') !== undefined;
    out.u8(isName ? 1 : 0).u8(0);
    if (isName) out.u32(0x100000).u32(0x100000).u32(0x4000).u32(0x4000);
    else range().write(out, from, book);
    if (isName) text('name').write(out, from, book);
    text('sheet').write(out, from, book);
    rel().write(out, from, book);
  },
);

// ---- sheets ----

const nullableCell = (name: string): Field => custom(
  (reader, to, book) => {
    if (reader.u32() === NONE) reader.skip(4);
    else {
      reader.at -= 4;
      cell(name).read(reader, to, book);
    }
  },
  (out, from, book) => {
    if (getAttribute(from, name) === undefined) out.u32(NONE).u32(NONE); else cell(name).write(out, from, book);
  },
);
const IGNORED = flags(4, 'evalError', 'emptyCellReference', 'numberStoredAsText', 'formulaRange', 'formula', 'twoDigitTextYear',
  'unlockedFormula', 'listDataValidation',
  'calculatedColumn');

const COLUMN: readonly Field[] = [
  u32('min', { plus: 1 }), u32('max', { plus: 1 }), u32('width', { per: 256 }), u32('style', { usual: 0 }),
  flags(2, 'hidden', 'customWidth', 'bestFit', 'phonetic', 4, [3, 'outlineLevel', LEVELS], 1, 'collapsed'),
];

export const SHEET: readonly Shape[] = [
  many(129, 130, 'x:worksheet'),
  many(129, 130, 'x:chartsheet'),
  many(129, 130, 'x:dialogsheet'),
  many(129, 130, 'xm:macrosheet'),
  one(147, 'x:sheetPr', [
    flags(3, '+x:pageSetUpPr/autoPageBreaks', 2, '+published', 1, 'x:outlinePr/applyStyles', '+x:outlinePr/summaryBelow',
      '+x:outlinePr/summaryRight', 'x:pageSetUpPr/fitToPage', 1,
      '+x:outlinePr/showOutlineSymbols', 1, 'syncHorizontal', 'syncVertical', 'transitionEvaluation', 'transitionEntry',
      'filterMode', '+enableFormatConditionsCalculation'),
    color('x:tabColor'), nullableCell('syncRef'), text('codeName'),
  ]),
  one(651, 'x:sheetPr', [flags(2, '+published'), color('x:tabColor'), text('codeName')], { inside: 'x:chartsheet' }),
  one(148, 'x:dimension', [range()]),
  ...VIEWS,
  one(485, 'x:sheetFormatPr', [
    u32('defaultColWidth', { none: NONE, per: 256 }), u16('baseColWidth', { usual: 8 }), u16('defaultRowHeight', { per: 20 }),
    flags(2, 'customHeight', 'zeroHeight', 'thickTop', 'thickBottom'),
    u8('outlineLevelRow', { usual: 0 }), u8('outlineLevelCol', { usual: 0 }),
  ]),
  many(390, 391, 'x:cols'),
  one(60, 'x:col', COLUMN, { inside: 'x:cols' }),
  one(60, 'x:col', COLUMN, { group: 'x:cols', only: 'reading' }), // some programs leave out what begins the list and ends it
  one(663, 'x:sheetCalcPr', [flags(1, 'fullCalcOnLoad')]),
  one(679, 'x:sheetProtection', [u32('spinCount', { usual: 0 }), yes('u32', 'content'), yes('u32', 'objects'), iso()], {
    inside: 'x:chartsheet', extra: 'hashValue',
  }),
  one(669, 'x:sheetProtection', [hex16('password'), yes('u32', 'content'), yes('u32', 'objects')], { inside: 'x:chartsheet' }),
  one(678, 'x:sheetProtection', [u32('spinCount', { usual: 0 }), ...LOCKS, iso()], { extra: 'hashValue' }),
  one(535, 'x:sheetProtection', [hex16('password'), ...LOCKS]),
  one(680, 'x:protectedRange', [u32('spinCount', { usual: 0 }), ranges(), text('name'), NOBODY, iso()], {
    group: 'x:protectedRanges', extra: 'hashValue',
  }),
  one(536, 'x:protectedRange', [hex16('password'), ranges(), text('name'), NOBODY], { group: 'x:protectedRanges' }),
  many(500, 501, 'x:scenarios', [u16('current', { usual: 0 }), u16('show', { usual: 0 }), ranges()]),
  many(502, 503, 'x:scenario',
    [count('x:inputCells', 'u16'), yes('u32', 'locked'), yes('u32', 'hidden'), text('name'), text('comment'), text('user')]),
  one(504, 'x:inputCells', [cell('r'), yes('u32', 'deleted'), skip(4), u16('numFmtId', { usual: 0 }), text('val')]),
  many(495, 496, 'x:dataConsolidate', [word('u8', 'function', FUNCTIONS, 'sum'), flags(1, 'leftLabels', 'topLabels', 'link')]),
  many(497, 498, 'x:dataRefs', [count('x:dataRef')]),
  one(499, 'x:dataRef', [DATA_REF]),
  many(422, 425, 'x:customSheetViews'),
  many(423, 424, 'x:customSheetView',
    [guid('guid'), SHEET_NUMBER, u32('scale', { usual: 100 }), u32('colorId', { usual: 64 }), CUSTOM_VIEW, FIRST_CELL]),
  many(653, 654, 'x:customSheetViews', [], { inside: 'x:chartsheet' }),
  many(655, 656, 'x:customSheetView', [
    guid('guid'), SHEET_NUMBER, u32('scale', { usual: 100 }), flags(4, [2, 'state', STATES], 'zoomToFit'),
  ], { inside: 'x:chartsheet' }),
  many(177, 178, 'x:mergeCells', [count('x:mergeCell')]),
  one(176, 'x:mergeCell', [range()]),
  one(537, 'x:phoneticPr', [
    u16('fontId'),
    word('u32', 'type', ['halfwidthKatakana', 'fullwidthKatakana', 'Hiragana', 'noConversion'], 'fullwidthKatakana'),
    word('u32', 'alignment', ['noControl', 'left', 'center', 'distributed'], 'left'),
  ]),
  one(494, 'x:hyperlink', [range(), rel(), text('location'), text('tooltip'), text('display')], { group: 'x:hyperlinks' }),
  ...PAGE,
  one(625, 'x:customPr', [text('name'), rel()], { group: 'x:customProperties' }),
  many(605, 606, 'x:cellWatches'),
  one(607, 'x:cellWatch', [cell('r')]),
  many(648, 650, 'x:ignoredErrors'),
  one(649, 'x:ignoredError', [IGNORED, ranges()]),
  one(550, 'x:drawing', [rel()]),
  one(551, 'x:legacyDrawing', [rel()]),
  one(552, 'x:legacyDrawingHF', [rel()]),
  one(562, 'x:picture', [rel()]),
  many(638, 640, 'x:oleObjects'),
  one(639, 'x:oleObject', [OLE]),
  many(643, 645, 'x:controls'),
  one(644, 'x:control', [u32('shapeId'), rel(), text('name')]),
  many(660, 662, 'x:tableParts', [count('x:tablePart')]),
  one(661, 'x:tablePart', [rel()]),
  many(1079, 1080, 'x14:slicerList', [], { uri: EXTENSION.slicers }),
  many(1079, 1080, 'x14:slicerList', [], { uri: EXTENSION.tableSlicers, version: SINCE_2013, only: 'reading' }), // says no more than the version
  many(1081, 1082, 'x14:slicer', [header({ rel: 'r:id' })]),
  many(2087, 2088, 'x15:timelineRefs', [], { uri: EXTENSION.timelines, version: SINCE_2013 }),
  many(2089, 2090, 'x15:timelineRef', [header({ rel: 'r:id' })]),
  many(1169, 1170, 'x14:ignoredErrors', [], { uri: EXTENSION.ignored }),
  one(1105, 'x14:ignoredError', [header({ ranges: 'xm:sqref' }), IGNORED]),
];
