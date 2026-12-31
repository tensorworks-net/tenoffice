// The records of the workbook part. Names and other workbooks are in ../links.ts.
import {
  custom, flags, f64, getAttribute, guid, header, hex16, i32, iso, nullable, range, readSheetId, rel, setAttribute, skip, text, u16,
  u32, u8, word, yes, type Field,
} from '../fields.ts';
import { RECORD } from '../records.ts';
import { many, one, type Shape } from '../tree.ts';
import { SINCE_2013 } from './slicers.ts';

// Where a window begins and ends on the screen; the attributes say how large it is.
const side = (start: string, size: string): Field => custom(
  (reader, to) => {
    const from = reader.i32(), end = reader.i32();
    setAttribute(to, start, String(from));
    setAttribute(to, size, String(Math.max(0, end - from)));
  },
  (out, from) => {
    const start_ = Number(getAttribute(from, start) ?? 0);
    out.u32(start_ >>> 0).u32((start_ + Number(getAttribute(from, size) ?? 0)) >>> 0);
  },
);
const LOCKS = flags(2, 'lockStructure', 'lockWindows', 'lockRevision');
const TRACKING = flags(1, 'chartTrackingRefBase');
// Excel 16 writes just the byte of flags. The published BrtWorkBookPr15
// record and files from earlier writers have a four-byte FRTBlank first.
const TRACKING_RECORD: Field = custom(
  (reader, to, book) => {
    if (reader.left >= 5) reader.skip(4);
    TRACKING.read(reader, to, book);
  },
  (out, from, book) => TRACKING.write(out.u32(0), from, book),
);

const SHEET_ID: Field = custom(
  (reader, to) => { setAttribute(to, 'sheetId', String(readSheetId(reader))); },
  (out, from) => { out.u32(Number(getAttribute(from, 'sheetId') ?? 1)); },
);

export const SHOWN_OBJECTS = ['all', 'placeholders', 'none'] as const;
export const STATES = ['visible', 'hidden', 'veryHidden'] as const;

const EXTENSION = {
  settings14: '{79F54976-1DA5-4618-B147-4CDE4B953A38}', settings15: '{140A7094-0E35-4892-8432-C4D2E57EDEB5}',
  slicers: '{BBE1A952-AA13-448e-AADC-164F8A28A991}',
  slicerPivots: '{876F7934-8845-4945-9796-88D515C7AA90}', tableSlicers: '{46BE6895-7355-4a93-B00E-2C351335B9C9}',
  timelines: '{D0CA8CA8-9F24-4464-BF8E-62219DCF47F9}', timelinePivots: '{A2CB5862-8E78-49c6-8D9D-AF26E26ADB89}',
};

export const WORKBOOK: readonly Shape[] = [
  many(131, 132, 'x:workbook'),
  one(128, 'x:fileVersion', [guid('codeName'), text('appName'), text('lastEdited'), text('lowestEdited'), text('rupBuild')]),
  one(676, 'x:fileSharing', [u32('spinCount'), yes('u16', 'readOnlyRecommended'), nullable('userName'), iso()], {
    extra: 'hashValue',
  }),
  one(548, 'x:fileSharing', [yes('u16', 'readOnlyRecommended'), hex16('reservationPassword'), nullable('userName')]),
  one(153, 'x:workbookPr', [
    flags(4, 'date1904', 1, '-showBorderUnselectedTables', 'filterPrivacy', 'promptedSolutions', '+showInkAnnotation', 'backupFile',
      '-saveExternalLinkValues',
      [2, 'updateLinks', ['userSet', 'never', 'always']], 'hidePivotFieldList', 'publishItems', 'checkCompatibility',
      [2, 'showObjects', SHOWN_OBJECTS],
      'showPivotChartFilter', '+autoCompressPictures', 1, 'refreshAllConnections'),
    u32('defaultThemeVersion', { usual: 0 }), text('codeName'),
  ]),
  one(677, 'x:workbookProtection', [
    u32('workbookSpinCount', { usual: 0 }), u32('revisionsSpinCount', { usual: 0 }), LOCKS,
    iso('workbookHashValue', 'workbookSaltValue', 'workbookAlgorithmName'),
    iso('revisionsHashValue', 'revisionsSaltValue', 'revisionsAlgorithmName'),
  ], { extra: 'workbookHashValue' }),
  one(534, 'x:workbookProtection', [hex16('workbookPassword'), hex16('revisionsPassword'), LOCKS]),
  many(135, 136, 'x:bookViews'),
  one(158, 'x:workbookView', [
    i32('xWindow', { usual: 0 }), i32('yWindow', { usual: 0 }), u32('windowWidth', { usual: 28800 }),
    u32('windowHeight', { usual: 15000 }), u32('tabRatio', { usual: 600 }), u32('firstSheet', { usual: 0 }),
    u32('activeTab', { usual: 0 }),
    flags(1, [2, 'visibility', ['visible', 'hidden', undefined, 'veryHidden']], 'minimized', '+showHorizontalScroll',
      '+showVerticalScroll', '+showSheetTabs',
      '+autoFilterDateGrouping'),
  ]),
  many(143, 144, 'x:sheets'),
  one(156, 'x:sheet', [word('u32', 'state', STATES, 'visible'), SHEET_ID, rel(), text('name')]),
  many(664, 666, 'x:functionGroups', [u8('builtInGroupCount', { usual: 16 })]),
  one(665, 'x:functionGroup', [text('name')]),
  one(157, 'x:calcPr', [
    u32('calcId'), word('u32', 'calcMode', ['manual', 'auto', 'autoNoTable'], 'auto'), u32('iterateCount', { usual: 100 }),
    f64('iterateDelta', { usual: 0.001 }),
    u32('concurrentManualCount', { usual: 1 }),
    flags(2, 'fullCalcOnLoad', [1, 'refMode', ['R1C1', 'A1'], 'A1'], 'iterate', '+fullPrecision', '-calcCompleted', '+calcOnSave',
      '+concurrentCalc',
      '?concurrentManualCount', 'forceFullCalc'),
  ]),
  one(549, 'x:oleSize', [range()]),
  one(397, 'x:customWorkbookView', [
    side('xWindow', 'windowWidth'), side('yWindow', 'windowHeight'), u32('activeSheetId'), u32('tabRatio', { usual: 600 }),
    guid('guid'), u16('mergeInterval', { usual: 0 }),
    flags(4, 'minimized', '+showHorizontalScroll', '+showVerticalScroll', '+showSheetTabs', 'maximized', '+showFormulaBar',
      '+showStatusbar',
      [2, 'showComments', ['commNone', 'commIndicator', 'commIndAndComment'], 'commIndicator'], [2, 'showObjects', SHOWN_OBJECTS],
      '+includePrintSettings',
      '+includeHiddenRowCol', 'autoUpdate', 'changesSavedWin', 'onlySync', 'personalView'),
    text('name'),
  ], { group: 'x:customWorkbookViews' }),
  many(384, 385, 'x:pivotCaches'),
  many(386, 387, 'x:pivotCache', [u32('cacheId'), rel()]),
  one(154, 'x:smartTagPr', [flags(1, 'embed', [2, 'show', ['all', 'none', 'noIndicator']])]),
  many(597, 598, 'x:smartTagTypes'),
  one(596, 'x:smartTagType', [text('namespaceUri'), text('name'), nullable('url')]),
  one(1117, 'x14:workbookPr', [skip(4), flags(1, 'discardImageEditData'), u32('defaultImageDpi', { usual: 220 }), skip(4)], {
    uri: EXTENSION.settings14,
  }),
  one(2091, 'x15:workbookPr', [TRACKING_RECORD], { uri: EXTENSION.settings15, version: SINCE_2013 }),
  many(1113, 1114, 'x14:pivotCaches', [], { uri: EXTENSION.slicerPivots }),
  many(1133, 1134, 'x:pivotCache', [header({ rel: 'r:id' }), u32('cacheId')], { inside: 'x14:pivotCaches' }),
  many(1070, 1071, 'x14:slicerCaches', [], { uri: EXTENSION.slicers }),
  many(1072, 1073, 'x14:slicerCache', [header({ rel: 'r:id' })], { inside: 'x14:slicerCaches' }),
  many(2080, 2081, 'x15:timelineCachePivotCaches', [], { uri: EXTENSION.timelinePivots, version: SINCE_2013 }),
  one(2082, 'x:pivotCache', [header({ rel: 'r:id' }), u32('cacheId')], { inside: 'x15:timelineCachePivotCaches' }),
  many(2083, 2084, 'x15:timelineCacheRefs', [], { uri: EXTENSION.timelines, version: SINCE_2013 }),
  many(2085, 2086, 'x15:timelineCacheRef', [header({ rel: 'r:id' })]),
  many(2075, RECORD.FRTEnd, 'x15:slicerCaches', [], { uri: EXTENSION.tableSlicers, version: SINCE_2013 }),
  one(2076, 'x14:slicerCache', [header({ rel: 'r:id' })], { inside: 'x15:slicerCaches' }),
  many(5095, 5096, 'xcalcf:calcFeatures', [], { uri: '{B58B0392-4F1F-4190-BB64-5DF3571DCE5F}', version: 0x1100 }),
  one(5097, 'xcalcf:feature', [skip(4), text('name')], { inside: 'xcalcf:calcFeatures' }),
  // Excel 16.0 writes the required version first (zero when no formula needs it), then the selected one.
  one(5135, 'xlwcv:version', [skip(4), u32('warnBelowVersion'), u32('setVersion')], {
    uri: '{D14903EA-33C4-47F7-8F05-3474C54BE107}', version: 0x2004d,
  }),
];
