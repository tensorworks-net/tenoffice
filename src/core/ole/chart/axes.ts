// The axes of a chart: a pair or three for each of its two groups.
import type { Axis, BuiltInUnit, ChartLook, TickMark, TimeUnit, Wall } from '../../chart/model.ts';
import type { Fill } from '../../drawing/model.ts';
import { AXIS_LOOKS, newerLook, newerProperties, newerText, PROPERTIES } from './newer.ts';
import { C, inside, type Node } from './records.ts';
import {
  asInWindow, colorOf, NO_LINE, PAPER, readArea, readFont, readLine, readPicture, readTurn, THIN, type LookNeeds,
} from './looks.ts';

export interface AxisNeeds extends LookNeeds {
  readonly code: (id: number) => string | undefined;           // of a number format
  readonly biff: number;
}

export const TICKS: readonly TickMark[] = ['none', 'inside', 'outside', 'cross'];
export const LABELS = ['none', 'low', 'high', 'nextTo'] as const;
export const TIME_UNITS: readonly TimeUnit[] = ['days', 'months', 'years'];
export const DISPLAY_UNITS: readonly (BuiltInUnit | undefined)[] = [
  undefined, 'hundreds', 'thousands', 'tenThousands', 'hundredThousands', 'millions', 'tenMillions', 'hundredMillions',
  'billions', 'trillions',
];
export const KINDS = ['category', 'value', 'series'] as const;
export const LINES = ['line', 'major', 'minor', 'wall'] as const;

const FLOOR: Fill = { type: 'solid', color: { rgb: 'C0C0C0' } };

export interface AxisParts { readonly axis: Axis; readonly wall?: Wall }

export function readAxis(node: Node, id: string, needs: AxisNeeds): AxisParts {
  // Of a chart of points both axes have values, and the one across is still said to be the first.
  const named = KINDS[node.data().u16()] ?? 'category';
  const kind = named === 'category' && inside(node, C.ValueRange) ? 'value' : named;
  const lines: Partial<Record<(typeof LINES)[number], Node>> = {};
  let isDeleted = false;                   // which is said with its line: of what else there is of it, nothing is shown
  // What a line is of is said in front of it.
  for (const [i, one] of node.children.entries()) {
    const what = one.type === C.AxisLine ? LINES[one.data().u16()] : undefined;
    const next = node.children.slice(i + 1, i + 3).find(({ type }) => type === C.LineFormat);
    if (!what || !next) continue;
    lines[what] = next;
    if (what === 'line') {
      const reader = next.data(), style = reader.skip(4).u16();
      isDeleted = style === NO_LINE && (reader.skip(2).u16() & 4) === 0;
    }
  }
  const grid = (what: 'major' | 'minor'): ChartLook => {
    const found = readLine(lines[what], THIN, needs);
    return newerLook(node, needs.newer, AXIS_LOOKS[`${what}Gridlines`]) ?? (found ? { line: found } : {});
  };
  const newer = newerProperties(node, needs.newer), own = readLine(lines.line, THIN, needs), tick = inside(node, C.Tick), format = inside(node, C.IFmtRecord);
  const code = format && needs.code(format.data().u16()), font = readFont(node, needs);
  const { font: tickFont = font, body, ...ticks } = tick ? readTicks(tick, node, needs) : { majorTicks: needs.biff < 8 ? 'outside' : 'cross' } as const;
  const axis: Axis = {
    id, type: kind, ...(kind === 'value' ? readValues(node, newer) : readCategories(node)), ...ticks,
    ...(newer.has(PROPERTIES.labelsHigh) && { labels: 'high' as const }),
    ...(newerText(node, needs.newer) ?? { ...(tickFont && { font: tickFont }), ...(body && { body }) }),
    ...(newerLook(node, needs.newer) ?? { line: isDeleted ? { fill: { type: 'none' } } : own ?? asInWindow(THIN, needs) }),
    ...(lines.major && { majorGridlines: grid('major') }), ...(lines.minor && { minorGridlines: grid('minor') }),
    ...(isDeleted && { hidden: true }), ...(code && { format: code }), 
    ...(newer.get(PROPERTIES.singleLevel) && { singleLevel: true }),
  };
  if (!lines.wall) return { axis };
  const at = node.children.indexOf(lines.wall), rest: Node = { ...node, children: node.children.slice(at) };
  const fill = readArea(rest, needs, kind === 'value' ? FLOOR : PAPER), line = readLine(lines.wall, THIN, needs), picture = readPicture(rest);
  const look = newerLook(node, needs.newer, AXIS_LOOKS.wall, fill) ?? { ...(fill && { fill }), ...(line && { line }) };
  return { axis, wall: { ...look, ...(picture && { picture }) } };
}

function readTicks(tick: Node, node: Node, needs: AxisNeeds): Partial<Axis> {
  const reader = tick.data(), major = TICKS[reader.u8()], minor = TICKS[reader.u8()], labels = LABELS[reader.u8()];
  const rgb = reader.skip(1).u32(), flags = reader.skip(16).u16();
  const color = colorOf(rgb, reader.u16(), needs), turn = reader.u16();
  const turned = flags & 0x20 ? undefined
    : readTurn(turn) ?? readTurn([0, 255, 90, 180][(flags >> 2) & 7] ?? 0) ?? { rotation: 0 };
  const font = readFont(node, needs, flags & 1 ? undefined : color);
  return {
    ...(major && { majorTicks: major }), ...(minor && { minorTicks: minor }), ...(labels && { labels }), ...(font && { font }),
    ...(turned && { body: turned }),
  };
}

function readValues(node: Node, newer: ReadonlyMap<number, number>): Partial<Axis> {
  const range = inside(node, C.ValueRange), units = inside(node, C.YMult);
  let more: Partial<Axis> = {};
  if (units) {
    const reader = units.data().skip(4), kind = reader.i16(), custom = reader.f64();
    const unit = kind < 0 ? custom : DISPLAY_UNITS[kind], isShown = (reader.u16() & 2) !== 0;
    if (unit !== undefined) more = { displayUnits: { unit, ...(isShown && { label: {} }) } };
  }
  if (!range) return more;
  const reader = range.data(), [min, max, major, minor] = [reader.f64(), reader.f64(), reader.f64(), reader.f64()];
  const flags = reader.skip(8).u16(), isLog = (flags & 0x20) !== 0;
  const real = (value: number): number => (isLog ? 10 ** value : value), { logBase, min: least, max: most } = PROPERTIES;
  return {
    ...more, ...(!(flags & 1) && { min: newer.get(least) ?? real(min) }), ...(!(flags & 2) && { max: newer.get(most) ?? real(max) }),
    ...(!(flags & 4) && { majorUnit: real(major) }), ...(!(flags & 8) && { minorUnit: real(minor) }),
    ...(isLog && { logBase: newer.get(logBase) ?? 10 }), ...(flags & 0x40 && { reversed: true }),
  };
}

// Along an axis of shares Excel counts from 0 to 1, and Microsoft Graph in percent.
const MOST_OF_EXCEL = 2;
export function inShares(axis: Axis): Axis {
  const { min, max, majorUnit, minorUnit } = axis, set = Object.entries({ min, max, majorUnit, minorUnit }).filter((one): one is [string, number] => one[1] !== undefined);
  return axis.type === 'value' && set.some(([, value]) => Math.abs(value) > MOST_OF_EXCEL) ? { ...axis, ...Object.fromEntries(set.map(([name, value]) => [name, value / 100])) } : axis;
}

// Where dates are placed by month or year, they are the number of these since January of 1900.
const DAY = 86_400_000, UNIX_EPOCH = 25_569;
export const dateOf = (count: number, unit: TimeUnit = 'days'): number =>
  (unit === 'days' ? count : Date.UTC(1900, unit === 'months' ? count : count * 12, 1) / DAY + UNIX_EPOCH);
export function countOf(date: number, unit: TimeUnit = 'days'): number {
  const at = new Date((date - UNIX_EPOCH) * DAY), years = at.getUTCFullYear() - 1900;
  return unit === 'days' ? date : unit === 'months' ? years * 12 + at.getUTCMonth() : years;
}

function readCategories(node: Node): Partial<Axis> {
  const range = inside(node, C.CatSerRange), dates = inside(node, C.AxcExt), labels = inside(node, C.CatLab);
  const result: { -readonly [K in keyof Axis]?: Axis[K] } = {};
  if (range) {
    const reader = range.data(), every = reader.skip(2).i16(), marks = reader.i16(), flags = reader.u16();
    if (every > 1) result.labelEvery = every;
    if (marks > 1) result.tickEvery = marks;
    if (flags & 4) result.reversed = true;
  }
  if (labels) {
    const reader = labels.data().skip(4), offset = reader.u16();
    const align = ([undefined, 'left', 'center', 'right'] as const)[reader.u16()], isAuto = reader.u16() & 1;
    if (offset !== 100) result.labelOffset = offset;
    if (align && align !== 'center') result.labelAlign = align;
    if (isAuto) delete result.labelEvery;
    else if (range && result.labelEvery === undefined) result.labelEvery = 1;
  }
  if (dates) {
    const reader = dates.data(), min = reader.u16(), max = reader.u16(), major = reader.u16();
    const majorUnit = TIME_UNITS[reader.u16()], minor = reader.u16(), minorUnit = TIME_UNITS[reader.u16()];
    const base = TIME_UNITS[reader.u16()], flags = reader.skip(2).u16(), isDate = (flags & 0x10) !== 0;
    if (flags & 0x80) result.auto = true;
    if (isDate) {
      result.type = 'date';
      if (!(flags & 1)) result.min = dateOf(min, base);
      if (!(flags & 2)) result.max = dateOf(max, base);
      if (!(flags & 4)) Object.assign(result, { majorUnit: major, majorTimeUnit: majorUnit });
      if (!(flags & 8)) Object.assign(result, { minorUnit: minor, minorTimeUnit: minorUnit });
      if (!(flags & 0x20) && base) result.baseTimeUnit = base;
    }
  }
  return result;
}

// Where the other axis crosses this one, which the model says of the other. Newer programs write a day whatever the unit.
export function readCrossing(node: Node | undefined, isNewer = false): Axis['crossesAt'] {
  const values = inside(node, C.ValueRange), categories = inside(node, C.CatSerRange), dates = inside(node, C.AxcExt);
  if (values) {
    const reader = values.data().skip(32), at = reader.f64(), flags = reader.u16();
    return flags & 0x80 ? 'max' : flags & 0x10 ? 'auto' : flags & 0x20 ? 10 ** at : at;
  }
  if (!categories) return 'auto';
  const reader = categories.data(), at = reader.i16(), flags = reader.skip(4).u16();
  if (flags & 2) return 'max';
  if (dates) {
    const more = dates.data().skip(12), base = TIME_UNITS[more.u16()], date = more.u16(), kinds = more.u16();
    if (kinds & 0x10) return kinds & 0x40 ? 'auto' : dateOf(date, isNewer ? 'days' : base);
  }
  return at > 1 ? at : 'auto';
}
export const isBetween = (node: Node | undefined): boolean => {
  const range = inside(node, C.CatSerRange);
  return range ? (range.data().skip(6).u16() & 1) !== 0 : !inside(node, C.ValueRange);
};
