// How a sheet is shown and printed, and what may be done to it.
import type { PageSetup, Sheet, SheetView } from '../../model.ts';
import { writeFrozen } from '../../frozen.ts';
import { parseCell, parseRanges } from '../../refs.ts';
import { ALLOWED, IGNORED } from '../read/view.ts';
import { RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';
import { writeLong } from '../../../core/ole/biff/text.ts';
import { writeLongColor } from '../look.ts';
import { LAST_COLUMN, LAST_ROW } from './ranges.ts';
import type { Palette } from './palette.ts';
import { writeRanges } from './ranges.ts';
import { future } from './styles.ts';

const twips = (points: number): number => Math.round(points * 20);
const inches = (points: number): number => points / 72;

// ---- windows ----

export function writeView(records: RecordWriter, view: SheetView, isActive: boolean, isChart: boolean): void {
  const {
    mode = 'normal', gridLines = true, headings = true, zeros = true, formulas, rtl, gridColor, selected, zoom = 1,
    split,
  } = view;
  const frozen = writeFrozen({ ...view, frozenRows: Math.min(view.frozenRows ?? 0, LAST_ROW), frozenColumns: Math.min(view.frozenColumns ?? 0, LAST_COLUMN) });
  const isFrozen = frozen.rows > 0 || frozen.columns > 0;
  const percent = Math.round(Math.min(Math.max(zoom, 0.1), 4) * 100), first = place(frozen.topLeft);
  records.record(RECORD.Window2, (out) => {
    out.u16((formulas ? 1 : 0) | (gridLines ? 2 : 0) | (headings ? 4 : 0) | (isFrozen ? 0x108 : 0) | (zeros ? 0x10 : 0)
      | (gridColor === undefined ? 0x20 : 0)
      | (rtl ? 0x40 : 0) | 0x80 | (selected || isActive ? 0x200 : 0) | (isActive ? 0x400 : 0)
      | (mode === 'pageBreaks' ? 0x800 : 0));
    out.u16(first.row).u16(first.column).u16(gridColor ?? 64).u16(0);
    if (!isChart) out.u16(mode === 'pageBreaks' ? percent : 0).u16(mode === 'pageBreaks' ? 0 : percent).u32(0);
  });
  if (mode === 'pageLayout') future(records, RECORD.PLV, (out) => out.u16(percent).u16(1));
  if (percent !== 100) records.record(RECORD.Scl, (out) => out.u16(percent).u16(100));
  if (isChart) return;
  if (isFrozen || split) {
    const { x = 0, y = 0 } = split ?? {}, across = isFrozen ? frozen.columns : twips(x), down = isFrozen ? frozen.rows : twips(y);
    const { row, column } = place(frozen.paneTopLeft), active = across ? (down ? 0 : 1) : 2;
    records.record(RECORD.Pane, (out) => out.u16(across).u16(down).u16(row).u16(column).u16(active));
    // Each part has a selection; the one that is worked in has the real one
    for (const pane of across && down ? [3, 1, 2, 0] : across ? [3, 1] : [3, 2]) writeSelection(records, pane, view);
  } else writeSelection(records, 3, view);
}

const place = (name: string): { readonly row: number; readonly column: number } => {
  const { row, column } = parseCell(name) ?? { row: 0, column: 0 };
  return { row: Math.min(row, LAST_ROW), column: Math.min(column, LAST_COLUMN) };
};

function writeSelection(records: RecordWriter, pane: number, { active = 'A1', selection }: SheetView): void {
  const { row, column } = place(active);
  const given = parseRanges(selection ?? active).filter(({ top, left }) => top <= LAST_ROW && left <= LAST_COLUMN).slice(0, 1300);
  const found = given.findIndex(({ top, bottom, left, right }) => row >= top && row <= bottom && column >= left && column <= right);
  // The active cell has to be in one of the ranges
  const ranges = found >= 0 ? given : [...given, { top: row, bottom: row, left: column, right: column }];
  const at = found >= 0 ? found : given.length;
  records.record(RECORD.Selection, (out) => {
    out.u8(pane).u16(row).u16(column).u16(at).u16(ranges.length);
    for (const { top, bottom, left, right } of ranges) {
      out.u16(top).u16(Math.min(bottom, LAST_ROW)).u8(left).u8(Math.min(right, LAST_COLUMN));
    }
  });
}

// ---- pages ----

const ERRORS = ['displayed', 'blank', 'dash', 'NA'] as const;
const NEVER_DEFINED = { left: 0.75 * 72, right: 0.75 * 72, top: 72, bottom: 72, header: 36, footer: 36 };

export function writePage(records: RecordWriter, page: PageSetup): void {
  const { headerFooter = {}, margins = NEVER_DEFINED, rowBreaks = [], columnBreaks = [] } = page;
  const breaks = (type: number, list: readonly number[], most: number): void => {
    const kept = list.filter((at) => at <= (type === RECORD.HorizontalPageBreaks ? LAST_ROW : LAST_COLUMN)).slice(0, 1026);
    if (kept.length) {
      records.record(type, (out) => { out.u16(kept.length); for (const at of kept) out.u16(at).u16(0).u16(most); });
    }
  };
  breaks(RECORD.HorizontalPageBreaks, rowBreaks, LAST_COLUMN);
  breaks(RECORD.VerticalPageBreaks, columnBreaks, LAST_ROW);
  const text = (type: number, value: string | undefined): void =>
    records.record(type, (out) => { if (value) writeLong(out, value.slice(0, 255)); });
  text(RECORD.Header, headerFooter.oddHeader);
  text(RECORD.Footer, headerFooter.oddFooter);
  records.value(RECORD.HCenter, page.centerHorizontally ? 1 : 0);
  records.value(RECORD.VCenter, page.centerVertically ? 1 : 0);
  for (const [type, value] of [
    [RECORD.LeftMargin, margins.left], [RECORD.RightMargin, margins.right], [RECORD.TopMargin, margins.top],
    [RECORD.BottomMargin, margins.bottom],
  ] as const) {
    records.record(type, (out) => out.f64(inches(value)));
  }
  records.record(RECORD.Setup, (out) => {
    const {
      paper, scale = 1, landscape, dpi = 0, copies = 1, order, blackAndWhite, draft, comments, firstPage, errors = 'displayed',
      fitWidth = 1, fitHeight = 1,
    } = page;
    out.u16(typeof paper === 'number' ? paper : 0).u16(Math.round(Math.min(Math.max(scale, 0.1), 4) * 100))
      .u16((firstPage ?? 1) & 0xffff).u16(fitWidth).u16(fitHeight);
    out.u16((order === 'overThenDown' ? 1 : 0) | (landscape ? 0 : 2) | (blackAndWhite ? 8 : 0) | (draft ? 0x10 : 0)
      | (comments && comments !== 'none' ? 0x20 : 0)
      | (firstPage === undefined ? 0 : 0x80) | (comments === 'atEnd' ? 0x200 : 0) | (Math.max(0, ERRORS.indexOf(errors)) << 10));
    out.u16(dpi).u16(dpi).f64(inches(margins.header)).f64(inches(margins.footer)).u16(copies);
  });
}

// What Excel 2007 added to headers and footers. Without it they do not align with the margins.
export function writeHeaderFooter(records: RecordWriter, { headerFooter }: PageSetup): void {
  if (!headerFooter) return;
  const {
    evenHeader = '', evenFooter = '', firstHeader = '', firstFooter = '', differentOddEven, differentFirst,
    scaleWithDocument = true, alignWithMargins = true,
  } = headerFooter;
  if (!differentOddEven && !differentFirst && scaleWithDocument && !alignWithMargins) return;
  const texts = [evenHeader, evenFooter, firstHeader, firstFooter].map((text) => text.slice(0, 255));
  future(records, RECORD.HeaderFooter, (out) => {
    out.zeros(16).u16((differentOddEven ? 1 : 0) | (differentFirst ? 2 : 0) | (scaleWithDocument ? 4 : 0)
      | (alignWithMargins ? 8 : 0));
    for (const text of texts) out.u16(text.length);
    for (const text of texts) if (text) writeLong(out, text);
  });
}

// ---- protection ----

const PROTECTION = 2, IGNORED_ERRORS = 3;  // kinds of shared features
const verifierOf = (extra: string | undefined): number =>
  parseInt(/password="([\dA-F]{1,4})"/i.exec(extra ?? '')?.[1] ?? '0', 16);

export function writeProtection(records: RecordWriter, { protection }: Pick<Sheet, 'protection'>): void {
  if (!protection) return;
  const { allowed, extra } = protection, verifier = verifierOf(extra);
  records.value(RECORD.Protect, 1);
  if (!allowed.includes('scenarios')) records.value(RECORD.ScenarioProtect, 1);
  if (!allowed.includes('objects')) records.value(RECORD.ObjProtect, 1);
  if (verifier) records.value(RECORD.Password, verifier);
}

const FEATURE_HEADERS = [
  [
    PROTECTION,
    ({ protection }: Sheet) =>
      protection && ALLOWED.reduce((bits, name, i) => bits | (i > 1 && protection.allowed.includes(name) ? 1 << i : 0), 0),
  ],
] as const;

export function writeFeatures(records: RecordWriter, sheet: Sheet): void {
  for (const [kind, bitsOf] of FEATURE_HEADERS) {
    const bits = bitsOf(sheet);
    if (bits !== undefined || sheet.protectedRanges?.length) {
      future(records, RECORD.FeatHdr, (out) => out.u16(kind).u8(1).u32(0xffffffff).u32(bits ?? 0x4400));
    }
  }
  (sheet.protectedRanges ?? []).forEach(({ name, ranges, extra }) => {
    writeFeature(records, PROTECTION, ranges, (out) => writeLong(out.u32(0).u32(verifierOf(extra)), name));
  });
  if (!sheet.ignoredErrors?.length) return;
  future(records, RECORD.FeatHdr, (out) => out.u16(IGNORED_ERRORS).u8(1).u32(0));
  for (const { ranges, kinds } of sheet.ignoredErrors) {
    writeFeature(records, IGNORED_ERRORS, ranges,
      (out) => out.u32(IGNORED.reduce((bits, name, i) => bits | (kinds.includes(name) ? 1 << i : 0), 0)));
  }
}

function writeFeature(records: RecordWriter, kind: number, ranges: string, content: (out: RecordWriter['out']) => unknown): void {
  const list = parseRanges(ranges);
  if (!list.length) return;
  future(records, RECORD.Feat, (out) => {
    out.u16(kind).u8(0).u32(0).u16(list.length).u32(kind === IGNORED_ERRORS ? 4 : 0).u16(0);
    writeRanges(out, list, false);
    content(out);
  });
}

// ---- the sheet's tab ----

export function writeTab(records: RecordWriter, { tabColor }: Pick<Sheet, 'tabColor'>, palette: Palette): void {
  if (!tabColor) return;
  const index = palette.number(tabColor);
  future(records, RECORD.SheetExt, (out) => writeLongColor(out.u32(40).u32(index).u32(index), tabColor));
}
