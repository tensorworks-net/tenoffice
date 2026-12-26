// What a sheet says before and beside its cells: how it is shown, its columns, what is protected, which errors are fine.
import { entryOf } from '../../core/entries.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import { readFrozen, writeFrozen } from '../frozen.ts';
import type { Grid, GridBuilder } from '../grid.ts';
import { MAX_COLUMNS } from '../grid.ts';
import type { CellFont, CellFormat, ColumnInfo, Sheet, SheetView } from '../model.ts';
import { usualHeight } from '../widths.ts';
import { isUnknown, keepText, mergeExtra, type Known } from './extra.ts';
import {
  attributesOf, escapeInline, flag, flagOn, integer, isYes, number, percent, plain, readFields, refs, unescape, unless, words,
  writeFields, type Fields,
} from './fields.ts';

const some = <T extends object>(object: T): T | undefined => (Object.keys(object).length ? object : undefined);

// ---- the view ----

const VIEW: Fields<SheetView> = {
  mode: ['view', unless(words(['normal', 'pageLayout', 'pageBreaks'], { pageBreaks: 'pageBreakPreview' }), 'normal')],
  gridLines: ['showGridLines', flagOn],
  headings: ['showRowColHeaders', flagOn],
  zeros: ['showZeros', flagOn],
  formulas: ['showFormulas', flag],
  rtl: ['rightToLeft', flag],
  zoom: ['zoomScale', unless(percent, 1)],
  gridColor: ['colorId', integer],
  topLeft: ['topLeftCell', plain],
  selected: ['tabSelected', flag],
};
const PANE = ['xSplit', 'ySplit', 'topLeftCell', 'activePane', 'state'];

export function readView(sheet: XmlElement): Pick<Sheet, 'view' | 'otherViews'> {
  const [first, ...others] = elements(child(sheet, 'x:sheetViews'), 'x:sheetView');
  if (!first) return {};
  const pane = child(first, 'x:pane'),
    { xSplit = '0', ySplit = '0', topLeftCell: paneTopLeft, activePane = 'topLeft', state = 'split' } = pane?.attributes ?? {};
  const x = Number(xSplit) || 0, y = Number(ySplit) || 0, isFrozen = state !== 'split';
  const selections = [...elements(first, 'x:selection')];
  const { activeCell, sqref } =
    (selections.find((selection) => (selection.attributes['pane'] ?? 'topLeft') === activePane) ?? selections.at(-1))
      ?.attributes ?? {};
  const { gridColor, ...shown } = readFields(first, VIEW);
  const view: SheetView = {
    ...shown,
    ...(gridColor !== undefined && ['0', 'false'].includes(attribute(first, 'defaultGridColor') ?? '') && { gridColor }),
    ...(isFrozen && readFrozen({ rows: y, columns: x, topLeft: shown.topLeft ?? 'A1', paneTopLeft })),
    ...(!isFrozen && (x > 0 || y > 0) && { split: { ...(x > 0 && { x: x / 20 }), ...(y > 0 && { y: y / 20 }) } }), // twentieths of a point
    ...(!isFrozen && paneTopLeft && (x > 0 || y > 0) && { paneTopLeft }),
    ...(activeCell && activeCell !== 'A1' && { active: activeCell }),
    ...(sqref && sqref !== (activeCell ?? 'A1') && { selection: refs.read(sqref) }),
  };
  return {
    ...(some(view) && { view }),
    ...(others.length && { otherViews: others.map((other) => keepText(other).extra).join('') }),
  };
}

export function writeView({ view = {}, otherViews }: Pick<Sheet, 'view' | 'otherViews'>, isActive: boolean): XmlElement {
  const { split, active = 'A1', selection = active, gridColor } = view, frozen = writeFrozen(view), isFrozen = frozen.rows > 0 || frozen.columns > 0;
  const x = isFrozen ? frozen.columns : (split?.x ?? 0) * 20, y = isFrozen ? frozen.rows : (split?.y ?? 0) * 20;
  const pane = x && y ? 'bottomRight' : x ? 'topRight' : y ? 'bottomLeft' : undefined;
  return xml(
    'x:sheetViews', null,
    xml(
      'x:sheetView',
      {
        ...writeFields({ ...view, ...(isFrozen && view.topLeft && { topLeft: frozen.topLeft }) }, VIEW),
        ...(gridColor !== undefined && { defaultGridColor: '0' }),
        ...(isActive && { tabSelected: '1' }),
        workbookViewId: 0,
      },
      pane &&
        xml('x:pane', {
          xSplit: x || undefined, ySplit: y || undefined, topLeftCell: isFrozen ? frozen.paneTopLeft : view.paneTopLeft, activePane: pane,
          state: isFrozen ? 'frozen' : undefined,
        }),
      (pane || active !== 'A1' || selection !== 'A1') && xml('x:selection', { pane, activeCell: active, sqref: refs.write(selection) }),
    ),
    otherViews !== undefined && { raw: otherViews },
  );
}

// ---- rows and columns ----

const DEFAULTS: Fields<NonNullable<Sheet['defaults']>> = {
  baseColumnWidth: ['baseColWidth', integer],
  columnWidth: ['defaultColWidth', number],
  rowHeight: ['defaultRowHeight', number],
  custom: ['customHeight', flag],
  zeroHeight: ['zeroHeight', flag],
};
const COLUMN: Fields<ColumnInfo> = {
  width: ['width', number],
  hidden: ['hidden', flag],
  bestFit: ['bestFit', flag],
  custom: ['customWidth', flag],
  level: ['outlineLevel', { ...integer, read: (text) => number.read(text) || undefined }],
  collapsed: ['collapsed', flag],
};


// The height is kept even if it is the usual one: with another default font, rows would not be so high by themselves.
export const readDefaults = (sheet: XmlElement): Sheet['defaults'] => some(readFields(child(sheet, 'x:sheetFormatPr'), DEFAULTS));

// The width of columns that say none. Files have to say it, so it means nothing where nobody chose it.
const usualWidth = (defaults: Sheet['defaults']): number => defaults?.columnWidth ?? 9.140625;

export function readColumns(sheet: XmlElement, grid: GridBuilder, formats: readonly (CellFormat | undefined)[]): void {
  const defaults = readDefaults(sheet), usual = usualWidth(defaults);
  if (formats[0]) grid.columns(0, MAX_COLUMNS, { format: formats[0] }); // cells that are not there look like the first format
  for (const column of elements(child(sheet, 'x:cols'), 'x:col')) {
    const from = Number(attribute(column, 'min')) - 1,
      to = Math.min(Number(attribute(column, 'max')), MAX_COLUMNS),
      format = formats[Number(attribute(column, 'style') ?? 0)];
    const { width, ...rest } = readFields(column, COLUMN), others = { ...rest, ...(format && { format }) };
    // Where the sheet has no width for all, and nothing else is said of the column, somebody did choose it: programs differ
    // in what they take without it
    const isOnlyWidth = defaults?.columnWidth === undefined && !Object.keys(others).length;
    const isChosen = rest.custom || rest.bestFit || width !== usual || isOnlyWidth;
    const info: ColumnInfo = { ...(width !== undefined && isChosen && { width }), ...others };
    if (from >= 0 && to > from && Object.keys(info).length) grid.columns(from, to - from, info);
  }
}

export function writeColumns(
  grid: Grid,
  defaults: Sheet['defaults'],
  normal: CellFont | undefined, // of the style Normal
  formatIndex: (format: CellFormat | undefined) => number,
): (XmlElement | undefined)[] {
  const deepest = (infos: Iterable<readonly [number, number, { readonly level?: number }]>): number | undefined => {
    let most = 0;
    for (const [, , { level = 0 }] of infos) most = Math.max(most, level);
    return most || undefined;
  };
  const columns = [...grid.columns()],
    outline = { outlineLevelRow: deepest(grid.rows()), outlineLevelCol: deepest(columns) };
  return [
    defaults || outline.outlineLevelRow || outline.outlineLevelCol
      ? xml('x:sheetFormatPr', {
          ...writeFields(defaults ?? {}, DEFAULTS),
          ...(defaults?.rowHeight === undefined && { defaultRowHeight: usualHeight(normal) }),
          ...outline,
        })
      : undefined,
    columns.length
      ? xml(
          'x:cols', null,
          columns.map(([at, count, info]) =>
            xml('x:col', {
              min: at + 1,
              max: at + count,
              ...writeFields(info, COLUMN),
              ...(info.width === undefined && { width: usualWidth(defaults) }),
              ...(info.format && { style: formatIndex(info.format) }),
            }),
          ),
        )
      : undefined,
  ];
}

// ---- protection ----

// What a protected sheet can forbid, and whether it does so unless it says otherwise.
const ACTIONS: Readonly<Record<string, boolean>> = {
  objects: false, scenarios: false, formatCells: true, formatColumns: true, formatRows: true, insertColumns: true,
  insertRows: true, insertHyperlinks: true, deleteColumns: true, deleteRows: true, selectLockedCells: false, sort: true,
  autoFilter: true, pivotTables: true, selectUnlockedCells: false,
};

export function readProtection(sheet: XmlElement): Sheet['protection'] {
  const element = child(sheet, 'x:sheetProtection');
  if (!element || !isYes(attribute(element, 'sheet'))) return undefined;
  const allowed = Object.keys(ACTIONS).filter((action) => {
    const value = attribute(element, action);
    return !(value === undefined ? entryOf(ACTIONS, action) : isYes(value));
  });
  const rest = Object.entries(element.attributes).filter(([name]) => name !== 'sheet' && !(Object.hasOwn(ACTIONS, name)));
  return { allowed, ...(rest.length && keepText({ name: element.name, attributes: Object.fromEntries(rest), children: [] })) };
}

export function writeProtection(protection: Sheet['protection']): XmlElement | undefined {
  if (!protection) return undefined;
  const actions = Object.entries(ACTIONS).flatMap(([action, usual]) => {
    const forbids = !protection.allowed.includes(action);
    return forbids === usual ? [] : [[action, forbids]];
  });
  return mergeExtra(xml('x:sheetProtection', { sheet: true, ...Object.fromEntries(actions) }), protection.extra);
}

export function readProtectedRanges(sheet: XmlElement): Sheet['protectedRanges'] {
  const ranges = [...elements(child(sheet, 'x:protectedRanges'), 'x:protectedRange')].map((element) => {
    const { name = '', sqref = '', ...rest } = element.attributes;
    return {
      name: unescape(name),
      ranges: refs.read(sqref),
      ...((Object.keys(rest).length > 0 || element.children.length > 0) && keepText({ ...element, attributes: rest })),
    };
  });
  return ranges.length ? ranges : undefined;
}

export const writeProtectedRanges = (list: Sheet['protectedRanges']): XmlElement | undefined =>
  list?.length
    ? xml(
        'x:protectedRanges', null,
        list.map(({ name, ranges, extra }) =>
          mergeExtra(xml('x:protectedRange', { sqref: refs.write(ranges), name: escapeInline(name) }), extra),
        ),
      )
    : undefined;

// ---- errors that are fine ----

export function readIgnoredErrors(sheet: XmlElement): Sheet['ignoredErrors'] {
  const errors = [...elements(child(sheet, 'x:ignoredErrors'), 'x:ignoredError')].map(
    ({ attributes: { sqref = '', ...kinds } }) => ({
      ranges: refs.read(sqref),
      kinds: Object.keys(kinds).filter((kind) => isYes(entryOf(kinds, kind)) && !isUnknown(kind)),
    }),
  );
  return errors.length ? errors : undefined;
}

export const writeIgnoredErrors = (list: Sheet['ignoredErrors']): XmlElement | undefined =>
  list?.length
    ? xml(
        'x:ignoredErrors', null,
        list.map(({ ranges, kinds }) =>
          xml('x:ignoredError', { sqref: refs.write(ranges), ...Object.fromEntries(kinds.map((kind) => [kind, true])) }),
        ),
      )
    : undefined;

export const KNOWN_OF_VIEW: Readonly<Record<string, Known | true>> = {
  'x:sheetViews': {
    children: {
      'x:sheetView': {
        attributes: [...attributesOf(VIEW), 'defaultGridColor', 'workbookViewId'],
        children: { 'x:pane': { attributes: PANE }, 'x:selection': true, 'x:pivotSelection': true },
      },
    },
  },
  'x:sheetFormatPr': { attributes: [...attributesOf(DEFAULTS), 'outlineLevelRow', 'outlineLevelCol'] },
  'x:cols': true, 'x:protectedRanges': true,
  'x:ignoredErrors': { children: { 'x:ignoredError': true } },
};
