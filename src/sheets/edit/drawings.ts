// Pictures, shapes and charts on a sheet. They are edited by the commands of core/drawing/edit, which know drawings in
// lists, with frames; here each hangs on cells. So those are shown the drawings alone, and what they do is translated.
import { applyAll, type Edit, type Op, type Path } from '../../core/document/op.ts';
import { sourceFromCells } from '../../core/chart/cells.ts';
import { createChart, type ChartKind } from '../../core/chart/create.ts';
import { chart, insert, type DrawingSelection, type NewDrawing } from '../../core/drawing/edit/index.ts';
import type { Drawing, Frame } from '../../core/drawing/model.ts';
import type { Fonts } from '../../core/fonts/fonts.ts';
import type { Rect } from '../../core/paint/scene.ts';
import { formatAt } from '../format.ts';
import type { CellRange } from '../grid.ts';
import { frameOfDrawing } from '../layout/drawings.ts';
import { geometryOf, rangeRect, type SheetGeometry } from '../layout/geometry.ts';
import type { CellPoint, SheetAnchor, SheetDrawing, SparklineGroup, Workbook } from '../model.ts';
import { areaName, areaOf, cellName, parseCell } from '../refs.ts';
import { regionOf } from './region.ts';
import {
  heightOf, isIn, nothing, placesIn, selected, valuesOf, widthOf, type EditContext, type SheetCommand, type SheetSelection,
} from './selection.ts';

// ---- places ----

// Where a frame on the sheet hangs: on the kind of anchor that `like` is. Nothing is above or before the first cell, so
// what would be is moved in.
export function anchorOf(frame: Frame, geometry: SheetGeometry, like?: SheetAnchor): SheetAnchor {
  const { rows, columns, rtl } = geometry, quarter = (((frame.rotation ?? 0) % 180) + 180) % 180;
  const lies = (!like || 'to' in like) && quarter >= 45 && quarter < 135;
  const [width, height] = lies ? [frame.height, frame.width] : [frame.width, frame.height];
  const left = frame.x + (frame.width - width) / 2, x = Math.max(0, rtl ? -left - width : left);
  const y = Math.max(0, frame.y + (frame.height - height) / 2);
  const pointAt = (across: number, down: number): CellPoint => {
    const column = columns.at(across), row = rows.at(down);
    return { cell: cellName(row, column), dx: round(across - columns.start(column)), dy: round(down - rows.start(row)) };
  };
  if (like && !('from' in like)) return { x: round(x), y: round(y), width: round(width), height: round(height) };
  if (like && !('to' in like)) return { from: pointAt(x, y), width: round(width), height: round(height) };
  return { from: pointAt(x, y), to: pointAt(x + width, y + height) };
}
const round = (points: number): number => Math.round(points * 12_700) / 12_700; // files have whole units

// ---- the commands of drawings ----

const LIST: Path = ['drawings'];
type Page = Workbook & { readonly drawings: readonly Drawing[] };

// Does a command of core/drawing/edit on a sheet: `(page, drawings) => move(page, drawings, [10, 0])`. `drawings` are those
// selected, by paths like ['sheets', 0, 'drawings', 2, 'drawing']; for one that puts something in, `list` is where.
export function editDrawings(
  workbook: Workbook, index: number, selection: DrawingSelection, fonts: Fonts,
  command: (page: Page, selection: DrawingSelection, list: Path) => Edit<DrawingSelection>,
): Edit<DrawingSelection> {
  const sheet = workbook.sheets[index]!, geometry = geometryOf(workbook, sheet, fonts), { drawings = [] } = sheet;
  const home: Path = ['sheets', index, 'drawings'];
  const page: Page = { ...workbook, drawings: drawings.map((item) => ({ ...item.drawing, frame: frameOfDrawing(item, geometry) })) };
  const inPage = (path: Path): Path => [...LIST, ...path.slice(3, 4), ...path.slice(5)];
  const onSheet = (path: Path): Path =>
    (path[0] === LIST[0] ? [...home, ...path.slice(1, 2), ...(path.length > 1 ? ['drawing'] : []), ...path.slice(2)] : path);
  const chosen = selection.drawings.map((place) => ({ ...place, path: inPage(place.path) }));
  const { ops: made, selection: now } = command(page, { drawings: chosen }, LIST);
  if (!made.length) return { ops: [], selection };
  const held = (drawing: Drawing): SheetDrawing =>
    ({ anchor: anchorOf(drawing.frame ?? { x: 0, y: 0, width: 0, height: 0 }, geometry), drawing });
  // The commands change parts of frames, which have to be there.
  const framed = new Set(made.filter(({ path }) => path[2] === 'frame' && !drawings[path[1] as number]!.drawing.frame)
    .map(({ path }) => path[1] as number));
  const ops: Op[] = [
    ...[...framed].map((i) => ({ path: [...home, i, 'drawing', 'frame'], set: page.drawings[i]!.frame })),
    ...made.map((op): Op => ({
      ...op, path: onSheet(op.path),
      ...('insert' in op && op.path.length === 1 && op.path[0] === LIST[0] && { insert: (op.insert as readonly Drawing[]).map(held) }),
    })),
  ];
  // What they hang on follows from where they are in the end. How a drawing is turned is in its own frame.
  const wanted = applyAll(page, made).drawings, items = applyAll(workbook, ops).sheets[index]!.drawings ?? [];
  const settled = items.flatMap((item, i): Op[] => {
    const { frame } = wanted[i]!;
    return !frame || isNear(frameOfDrawing(item, geometry), frame)
      ? []
      : [{ path: [...home, i, 'anchor'], set: anchorOf(frame, geometry, item.anchor) }];
  });
  return { ops: [...ops, ...settled], selection: { drawings: now.drawings.map((place) => ({ ...place, path: onSheet(place.path) })) } };
}

const isNear = (a: Rect, b: Rect): boolean => (['x', 'y', 'width', 'height'] as const).every((key) => Math.abs(a[key] - b[key]) < 0.01);

// Whether they move and grow with their cells, only move, or neither.
export function setAnchoring(
  workbook: Workbook, index: number, selection: DrawingSelection, move: NonNullable<SheetDrawing['move']>,
): Edit<DrawingSelection> {
  const { drawings = [] } = workbook.sheets[index]!, items = [...new Set(selection.drawings.map(({ path }) => path[3] as number))];
  return {
    ops: items.filter((item) => (drawings[item]?.move ?? 'twoCell') !== move).map((item) => ({
      path: ['sheets', index, 'drawings', item, 'move'], set: move === 'twoCell' ? undefined : move,
    })),
    selection,
  };
}

export const insertDrawings = (workbook: Workbook, index: number, drawings: readonly NewDrawing[], fonts: Fonts): Edit<DrawingSelection> =>
  editDrawings(workbook, index, { drawings: [] }, fonts, (page, _, list) => insert(page, list, drawings));

// ---- charts ----

export interface NewChart extends EditContext {
  readonly fonts: Fonts;
  readonly title?: string;
  readonly byRow?: boolean;                // each row is a series. Default: as Excel guesses
  readonly frame?: Frame;                  // on the sheet. Default: beside the cells
}

const CHART_SIZE = { width: 360, height: 216 };

// A chart of the selected cells, or of the list around the active one.
export function insertChart(
  workbook: Workbook, selection: SheetSelection, kind: ChartKind, { title, byRow, frame, ...context }: NewChart,
): Edit<DrawingSelection> {
  const { index, sheet } = selected(workbook, selection), { range } = regionOf(workbook, selection, context);
  const source = sourceOf(workbook, selection, range, kind, byRow, context);
  if (!source.series.length) return { ops: [], selection: { drawings: [] } };
  const { x, y, width } = rangeRect(geometryOf(workbook, sheet, context.fonts), range);
  const place = frame ?? { x: sheet.view?.rtl ? x - CHART_SIZE.width - 18 : x + width + 18, y, ...CHART_SIZE };
  return insertDrawings(workbook, index, [chart(createChart(kind, source, title === undefined ? {} : { title }), place)], context.fonts);
}

function sourceOf(
  workbook: Workbook, selection: SheetSelection, range: CellRange, kind: ChartKind, byRow: boolean | undefined,
  context: EditContext,
) {
  const { index, sheet } = selected(workbook, selection), values = valuesOf(workbook, context);
  const cells = Array.from({ length: heightOf(range) }, (_, i) => Array.from({ length: widthOf(range) }, (_, j) => {
    const row = range.top + i, column = range.left + j, value = values.value(index, row, column);
    const { number } = formatAt(workbook, sheet, row, column);
    return {
      value: value === undefined ? null : typeof value === 'object' ? value.error : typeof value === 'boolean' ? Number(value) : value,
      ...(number !== undefined && number !== 'General' && { format: number }),
    };
  }));
  const formula = (top: number, left: number, bottom: number, right: number): string => {
    const part = { top: range.top + top, left: range.left + left, bottom: range.top + bottom, right: range.left + right };
    return areaName(areaOf(part, true, { sheet: sheet.name }));
  };
  return sourceFromCells(cells, { kind, ...(byRow !== undefined && { byRow }), formula });
}

// ---- sparklines ----

// Small charts in the selected cells, each of a row or a column of the source, which is on the same sheet.
export function addSparklines(
  workbook: Workbook, selection: SheetSelection, source: CellRange, type: SparklineGroup['type'] = 'line',
): SheetCommand {
  const { index, sheet, ranges } = selected(workbook, selection), cells = placesIn(sheet, ranges);
  const isByRow = cells.length === heightOf(source) && (widthOf(ranges[0]!) === 1 || cells.length !== widthOf(source));
  if (!isByRow && cells.length !== widthOf(source)) return nothing(selection);
  const part = (i: number): CellRange =>
    (isByRow ? { ...source, top: source.top + i, bottom: source.top + i } : { ...source, left: source.left + i, right: source.left + i });
  const lines = cells.map(([row, column], i) =>
    ({ cell: cellName(row, column), source: areaName(areaOf(part(i), false, { sheet: sheet.name })) }));
  const group: SparklineGroup = { type, lines, colors: { series: { theme: 'accent1' }, negative: { theme: 'accent2' } } };
  const { ops } = removeSparklines(workbook, selection);
  const left = applyAll(workbook, ops).sheets[index]!.sparklines?.length ?? 0;
  return { ops: [...ops, { path: ['sheets', index, 'sparklines'], at: left, remove: 0, insert: [group] }], selection };
}

export function removeSparklines(workbook: Workbook, selection: SheetSelection): SheetCommand {
  const { index, sheet: { sparklines = [] }, ranges } = selected(workbook, selection);
  const isGone = (cell: string): boolean => {
    const place = parseCell(cell);
    return place !== undefined && ranges.some((range) => isIn(range, place.row, place.column));
  };
  return {
    ops: sparklines.flatMap(({ lines }, i): Op[] => {
      if (lines.every(({ cell }) => isGone(cell))) return [{ path: ['sheets', index, 'sparklines'], at: i, remove: 1, insert: [] }];
      const path = ['sheets', index, 'sparklines', i, 'lines'];
      return lines.flatMap(({ cell }, at): Op[] => (isGone(cell) ? [{ path, at, remove: 1, insert: [] }] : [])).reverse();
    }).reverse(),
    selection,
  };
}
