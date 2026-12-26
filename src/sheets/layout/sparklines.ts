// The small charts in cells.
import { type Color, resolveColor } from '../../core/color.ts';
import { maxOf, minOf } from '../../core/lists.ts';
import { type Item, type Paint, type PathCommand, type Rect, rectPath, type Scene, solid } from '../../core/paint/scene.ts';
import type { CellRange } from '../grid.ts';
import type { Scalar, SparklineGroup, Workbook } from '../model.ts';
import { parseArea, parseCell, rangeOf } from '../refs.ts';
import { valuesIn } from './area-values.ts';
import type { CellSource } from './environment.ts';
import type { SheetGeometry } from './geometry.ts';
import type { Looks } from './look.ts';
import { memoize } from './memo.ts';
import { PIXEL } from './sizes.ts';

interface Sparkline {
  readonly group: SparklineGroup;
  readonly source: string;
}

const placesOf = memoize((groups: readonly SparklineGroup[]): ReadonlyMap<string, Sparkline> =>
  new Map(groups.flatMap((group) => group.lines.flatMap(({ cell, source }) => {
    const place = parseCell(cell);
    return place ? [[`${place.row},${place.column}`, { group, source }] as const] : [];
  }))));

export const sparklineAt = (groups: readonly SparklineGroup[] | undefined, row: number, column: number): Sparkline | undefined =>
  (groups?.length ? placesOf(groups).get(`${row},${column}`) : undefined);

interface Data {
  readonly workbook: Workbook;
  readonly sheet: number;                  // where the sparkline is
  readonly cells: CellSource;
  readonly geometry?: (sheet: number) => SheetGeometry; // to leave out what hidden rows and columns have
}

type Values = readonly (number | undefined)[]; // undefined: empty, or text

function areaIn({ workbook, sheet }: Data, name: string): (CellRange & { readonly sheet: number }) | undefined {
  const area = parseArea(name);
  if (!area) return undefined;
  const { sheet: prefix } = area;
  const index = prefix?.sheet === undefined ? sheet : workbook.sheets.findIndex(({ name: known }) => known.toLowerCase() === prefix.sheet!.toLowerCase());
  return index < 0 ? undefined : { ...rangeOf(area), sheet: index };
}

// Text counts as zero.
const numberOf = (value: Scalar | undefined, zero: boolean): number | undefined =>
  (typeof value === 'number' ? value : value === undefined ? (zero ? 0 : undefined) : typeof value === 'object' ? undefined : 0);

function valuesOf({ workbook, cells, geometry, ...rest }: Data, name: string, { empty, show }: SparklineGroup): Values {
  const area = areaIn({ workbook, cells, ...rest }, name);
  if (!area) return [];
  return valuesIn(cells, workbook.sheets[area.sheet], area, show?.includes('hidden') ? undefined : geometry?.(area.sheet)).values.flat()
    .map((value) => numberOf(value, empty === 'zero'));
}

const extreme = (kind: 'min' | 'max', lists: readonly Values[]): number =>
  lists.flat().reduce<number>((found, value) => (value === undefined ? found : Math[kind](found, value)), kind === 'min' ? Infinity : -Infinity);

export function paintSparkline({ group, source }: Sparkline, cell: Rect, data: Data, { colors }: Looks): Scene {
  const values = valuesOf(data, source, group), numbers = values.filter((value) => value !== undefined);
  if (!numbers.length) return [];
  const limit = (kind: 'min' | 'max', setting: SparklineGroup['min']): number =>
    (typeof setting === 'number' ? setting : extreme(kind, setting === 'group' ? group.lines.map((line) => valuesOf(data, line.source, group)) : [values]));
  let min = limit('min', group.min), max = limit('max', group.max);
  const isLine = group.type === 'line', shows = new Set(group.show), margin = 3 * PIXEL;
  const box = { x: cell.x + margin, y: cell.y + margin, width: cell.width - PIXEL - 2 * margin, height: cell.height - PIXEL - 2 * margin };
  if (box.width <= 0 || box.height <= 0) return [];
  const paintOf = (color: Color | undefined, usual: string): Paint => solid(resolveColor(color ?? { rgb: usual }, colors));
  const own = group.colors ?? {}, series = paintOf(own.series, '376092'), axis = paintOf(own.axis, '000000');

  const low = minOf(numbers), high = maxOf(numbers), first = values.findIndex((value) => value !== undefined);
  const last = values.findLastIndex((value) => value !== undefined);
  // The color of one point, by what is special about it. What is asked for last wins.
  const pointPaint = (value: number, i: number): Paint | undefined => {
    let paint: Paint | undefined = isLine && shows.has('markers') ? paintOf(own.markers, '376092') : undefined;
    if (shows.has('negative') && value < 0) paint = paintOf(own.negative, 'D00000');
    if (shows.has('first') && i === first) paint = paintOf(own.first, 'D00000');
    if (shows.has('last') && i === last) paint = paintOf(own.last, 'D00000');
    if (shows.has('low') && value === low) paint = paintOf(own.low, 'D00000');
    if (shows.has('high') && value === high) paint = paintOf(own.high, 'D00000');
    return paint;
  };
  const items: Item[] = [], mirrored = (x: number, width = 0): number => (group.rtl ? 2 * box.x + box.width - x - width : x);

  if (isLine) {
    if (min === max) [min, max] = [min - 1, max + 1];
    const places = placesInTime(values, group, data), radius = Math.max(1.4, (group.weight ?? 0.75) * 1.3);
    const x = (i: number): number => mirrored(box.x + box.width * places[i]!);
    const y = (value: number): number => box.y + box.height * (1 - (value - min) / (max - min));
    const path: PathCommand[] = [];
    let isApart = true;
    values.forEach((value, i) => {
      if (value === undefined) isApart ||= group.empty !== 'span';
      else {
        path.push([isApart ? 'M' : 'L', x(i), y(value)]);
        isApart = false;
      }
    });
    if (shows.has('axis') && min < 0 && max > 0) items.push(axisLine(box, y(0), axis));
    items.push({ type: 'path', path, stroke: { paint: series, width: group.weight ?? 0.75, join: 'round', cap: 'round' } });
    values.forEach((value, i) => {
      const paint = value === undefined ? undefined : pointPaint(value, i);
      const mark = { x: x(i) - radius, y: y(value!) - radius, width: 2 * radius, height: 2 * radius };
      if (paint) items.push({ type: 'path', path: rectPath(mark), fill: paint });
    });
    return items;
  }

  const step = box.width / values.length, gap = Math.min(step * 0.2, 2), winLoss = group.type === 'winLoss';
  if (winLoss) [min, max] = [-1, 1];
  else if (typeof group.min !== 'number') min = Math.min(0, min) < 0 ? min : min === max ? 0 : min - (max - min) * 0.05;
  max = Math.max(max, min < 0 ? 0 : min);
  if (max === min) max = min + 1;
  const scale = box.height / (max - min), base = Math.min(max, Math.max(min, 0));
  const y = (value: number): number => box.y + (max - value) * scale;
  const bars = new Map<Paint, PathCommand[]>();
  values.forEach((value, i) => {
    if (!value) return;
    const shown = winLoss ? Math.sign(value) : Math.min(max, Math.max(min, value)), top = Math.min(y(shown), y(base));
    const height = Math.max(Math.abs(y(shown) - y(base)), PIXEL);
    const paint = pointPaint(value, i) ?? series, path = bars.get(paint) ?? [];
    path.push(...rectPath({
      x: mirrored(box.x + i * step + gap / 2, step - gap), y: shown < base ? y(base) : Math.min(top, y(base) - height), width: Math.max(0.3, step - gap), height,
    }));
    bars.set(paint, path);
  });
  for (const [paint, path] of bars) items.push({ type: 'path', path, fill: paint });
  if (shows.has('axis') && min < 0) items.push(axisLine(box, y(0), axis));
  return items;
}

const axisLine = ({ x, width }: Rect, y: number, paint: Paint): Item =>
  ({ type: 'path', path: [['M', x, y], ['L', x + width, y]], stroke: { paint, width: PIXEL } });

// Where each point is along the line, 0 to 1: at equal distances, or by its date.
function placesInTime(values: Values, group: SparklineGroup, data: Data): readonly number[] {
  const dates = group.dates === undefined ? [] : valuesOf(data, group.dates, { ...group, empty: 'gap' });
  const known = dates.filter((date) => date !== undefined);
  const from = minOf(known), length = maxOf(known) - from;
  if (known.length >= values.length && length > 0) return values.map((_, i) => ((dates[i] ?? from) - from) / length);
  return values.map((_, i) => (values.length > 1 ? i / (values.length - 1) : 0.5));
}
