// How a sheet is shown, and what may be done to it.
import { xml } from '../../../core/package/xml.ts';
import type { Sheet, SheetView } from '../../model.ts';
import { readFrozen } from '../../frozen.ts';
import { cellName, parseCell, rangesName } from '../../refs.ts';
import { keepText } from '../../xlsx/extra.ts';
import type { Reader } from '../../../core/ole/biff/bytes.ts';
import { indexedColor, readLongColor } from '../look.ts';
import { RECORD } from '../../../core/ole/biff/records.ts';
import type { Context, Handlers } from './context.ts';

export type Draft<T> = { -readonly [K in keyof T]?: T[K] };
export type SheetDraft = Draft<Omit<Sheet, 'view' | 'page' | 'id' | 'name'>> & {
  view: Draft<SheetView>;
  page: Draft<NonNullable<Sheet['page']>>;
  isDialog?: boolean;
};

// What Window2 says of the sheet, bit by bit.
const FORMULAS = 1, GRID = 2, HEADINGS = 4, FROZEN = 8, ZEROS = 0x10, OWN_GRID_COLOR = 0x20, RTL = 0x40, SELECTED = 0x200;
const BREAKS = 0x800;

// What a protected sheet still allows, by the bits of EnhancedProtection. The first two and the selections are allowed
// or not without it, too.
export const ALLOWED = [
  'objects', 'scenarios', 'formatCells', 'formatColumns', 'formatRows', 'insertColumns', 'insertRows', 'insertHyperlinks',
  'deleteColumns', 'deleteRows',
  'selectLockedCells', 'sort', 'autoFilter', 'pivotTables', 'selectUnlockedCells',
] as const;

// Which checks of formulas are off, by the bits of FFErrorCheck.
export const IGNORED = [
  'evalError', 'emptyCellReference', 'numberStoredAsText', 'formulaRange', 'formula', 'twoDigitTextYear', 'unlockedFormula',
  'listDataValidation', 'calculatedColumn',
] as const;
const USUAL_WIDTH = 8;                     // of columns, in digits
const PROTECTION = 2, IGNORED_ERRORS = 3;  // kinds of shared features

export const readRanges = (reader: Reader, count = reader.u16()): string => {
  const ranges = [];
  for (; count > 0 && reader.left >= 8; count--) {
    ranges.push({ top: reader.u16(), bottom: reader.u16(), left: reader.u16() & 0xff, right: reader.u16() & 0xff });
  }
  return rangesName(ranges.map(toEdges));
};

// What went to the edges of the sheet goes to the edges it has now.
export const toEdges = (range: { top: number; left: number; bottom: number; right: number }): {
  top: number;
  left: number;
  bottom: number;
  right: number
} => ({
  ...range, ...(range.top === 0 && range.bottom === 0xffff && { bottom: 0xfffff }),
  ...(range.left === 0 && range.right === 0xff && { right: 0x3fff }),
});

export function viewHandlers(sheet: SheetDraft, context: Context): Handlers & { readonly end: () => void } {
  const { view } = sheet, { biff } = context;
  let isProtected = false, objects = true, scenarios = true, enhanced: number | undefined, verifier = 0, activePane = 3;
  let isFrozen = false, pane: { x: number; y: number; top: number; left: number } | undefined, breaksZoom = 0, normalZoom = 0;
  let zoom = 0, pageZoom = 0;
  const selections = new Map<number, { active: string; ranges: string[] }>();
  // Only what is not as usual.
  const show = (flags: number, reader: Reader): void => {
    isFrozen = (flags & FROZEN) !== 0;
    Object.assign(view, flags & FORMULAS && { formulas: true }, !(flags & GRID) && { gridLines: false },
      !(flags & HEADINGS) && { headings: false },
      !(flags & ZEROS) && { zeros: false }, flags & RTL && { rtl: true });
    const topLeft = cellName(reader.u16(), reader.u16() & 0xff);
    if (topLeft !== 'A1') view.topLeft = topLeft;
  };
  return {
    [RECORD.Window2]: (reader) => {
      if (biff === 2) {
        const flag = (): number => (reader.u8() ? 1 : 0);
        show(flag() | (flag() * GRID) | (flag() * HEADINGS) | (flag() * FROZEN) | (flag() * ZEROS), reader);
        return;
      }
      const flags = reader.u16();
      if (flags & SELECTED) view.selected = true;
      if (reader.left < 4 || sheet.type === 'chartsheet') return;
      show(flags, reader);
      if (biff === 8) {
        const color = reader.u16();
        if (!(flags & OWN_GRID_COLOR) && color < 64) view.gridColor = color;
        if (flags & BREAKS) view.mode = 'pageBreaks';
        if (reader.left < 6) return;
        breaksZoom = reader.skip(2).u16();
        normalZoom = reader.u16();
      }
    },
    [RECORD.Scl]: (reader) => {
      const numerator = reader.u16(), denominator = reader.u16();
      if (denominator) zoom = numerator / denominator;
    },
    [RECORD.PLV]: (reader) => {
      pageZoom = reader.skip(12).u16();
      if (reader.u16() & 1) view.mode = 'pageLayout';
    },
    [RECORD.Pane]: (reader) => {
      const x = reader.u16(), y = reader.u16(), top = reader.u16(), left = reader.u16();
      pane = { x, y, top, left };
      if (reader.left) activePane = reader.u8();
    },
    [RECORD.Selection]: (reader) => {
      const at = reader.u8(), row = reader.u16(), column = reader.u16() & 0xff, count = reader.skip(2).u16(), ranges = [];
      for (let i = 0; i < count && reader.left >= 6; i++) {
        const top = reader.u16(), bottom = reader.u16(), left = reader.u8(), right = reader.u8();
        ranges.push(toEdges({ top, bottom, left, right }));
      }
      const known = selections.get(at), text = rangesName(ranges);
      if (known) known.ranges.push(text);
      else selections.set(at, { active: cellName(row, column), ranges: [text] });
    },
    [RECORD.Protect]: (reader) => { isProtected = reader.u16() !== 0; },
    [RECORD.ObjProtect]: (reader) => { objects = reader.u16() === 0; },
    [RECORD.ScenarioProtect]: (reader) => { scenarios = reader.u16() === 0; },
    [RECORD.Password]: (reader) => { verifier = reader.u16(); },
    [RECORD.FeatHdr]: (reader) => {
      const kind = reader.skip(12).u16();
      if (kind === PROTECTION && reader.skip(5).left >= 4) enhanced = reader.u32();
    },
    [RECORD.Feat]: (reader) => {
      const kind = reader.skip(12).u16(), count = reader.skip(5).u16(), ranges = readRanges(reader.skip(6), count);
      if (kind === PROTECTION) {
        const verifier = reader.skip(4).u32(), name = context.text.long(reader);
        sheet.protectedRanges = [
          ...sheet.protectedRanges ?? [],
          { name, ranges, ...(verifier && keepText(xml('x:protectedRange', { password: hex(verifier) }))) },
        ];
      } else if (kind === IGNORED_ERRORS) {
        const bits = reader.u32();
        sheet.ignoredErrors = [...sheet.ignoredErrors ?? [], { ranges, kinds: IGNORED.filter((_, bit) => bits & (1 << bit)) }];
      }
    },
    [RECORD.SheetExt]: (reader) => {
      const index = reader.skip(16).u32() & 0x7f, color = reader.left >= 20 ? readLongColor(reader.skip(4)) : undefined;
      if (color && !('indexed' in color && color.indexed !== index)) sheet.tabColor = color;
      else if (index >= 8 && index < 64) sheet.tabColor = indexedColor(index)!;
    },
    [RECORD.WsBool]: (reader) => {
      const flags = reader.u16();
      if (flags & 0x10) sheet.isDialog = true;
      const below = (flags & 0x40) !== 0, right = (flags & 0x80) !== 0;
      if (!below || !right) sheet.outline = { ...(!below && { summaryBelow: false }), ...(!right && { summaryRight: false }) };
    },
    [RECORD.DefColWidth]: (reader) => {
      const width = reader.u16();
      if (width !== USUAL_WIDTH) sheet.defaults = { ...sheet.defaults, baseColumnWidth: width };
    },
    [RECORD.DxGCol]: (reader) => { sheet.defaults = { ...sheet.defaults, columnWidth: reader.u16() / 256 }; },
    [RECORD.DefaultRowHeight]: (reader) => {
      const flags = biff === 2 ? 0 : reader.u16(), height = reader.u16() & 0x7fff;
      if (height) sheet.defaults = { ...sheet.defaults, rowHeight: height / 20, ...(flags & 1 && { custom: true }), ...(flags & 2 && { zeroHeight: true }) };
    },
    [RECORD.CodeName]: (reader) => { sheet.code = context.text.long(reader); },

    // Puts together what several records say.
    end: () => {
      const now = view.mode === 'pageBreaks' ? breaksZoom / 100 : view.mode === 'pageLayout' ? pageZoom / 100 : 0;
      const scale = zoom || now || (view.mode ? 0 : normalZoom / 100);
      if (scale && scale !== 1) view.zoom = scale;
      if (pane) {
        const { x, y, top, left } = pane;
        const first = parseCell(view.topLeft ?? 'A1')!, paneTopLeft = cellName(top, left < 256 ? left : isFrozen && x ? first.column + x : 0); // some files say 0x4000
        if (isFrozen) Object.assign(view, readFrozen({ rows: y, columns: x, topLeft: view.topLeft ?? 'A1', paneTopLeft }));
        else Object.assign(view, { paneTopLeft }, (x || y) && { split: { ...(x && { x: x / 20 }), ...(y && { y: y / 20 }) } });
      }
      const selection = selections.get(activePane) ?? selections.get(3);
      if (selection) {
        const { active, ranges } = selection, all = ranges.join(' ');
        Object.assign(view, active !== 'A1' && { active }, all !== active && { selection: all });
      }
      if (isProtected) {
        const bits = enhanced ?? 0x4400;       // without a word on it: cells can be selected
        const allowed = ALLOWED.filter((name, bit) =>
          (name === 'objects' ? objects : name === 'scenarios' ? scenarios : bits & (1 << bit)));
        sheet.protection = { allowed, ...(verifier && keepText(xml('x:sheetProtection', { password: hex(verifier) }))) };
      }
    },
  };
}

const hex = (verifier: number): string => verifier.toString(16).toUpperCase().padStart(4, '0');
