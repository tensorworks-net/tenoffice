// Axes as records: the opposite of axes.ts.
import type { Axis, ChartLook, ChartTitle, Wall } from '../../../core/chart/model.ts';
import type { ShapeLook } from '../../../core/drawing/model.ts';
import type { Automatic } from '../../../core/chart/paint/automatic.ts';
import type { StyleTable } from '../write/styles.ts';
import { countOf, DISPLAY_UNITS, LABELS, LINES, TICKS, TIME_UNITS } from '../../../core/ole/chart/axes.ts';
import { C, UNITS } from '../../../core/ole/chart/records.ts';
import { AXIS_LOOKS } from '../../../core/ole/chart/newer.ts';
import { writeOwnLook, writeOwnText } from './write-newer.ts';
import { over, PROPERTY_OF, rgbNumber, spelled, turnOf, writeArea, writeLine, writeNewer, writeNode, writeWrapped } from './write-looks.ts';
import { chartFont, writeText, type TextTarget } from './write-titles.ts';

export interface AxisTarget extends TextTarget {
  readonly styles: StyleTable;
  readonly automatic: Automatic;
}

const START_OBJECT = 0x854, END_OBJECT = 0x855, UNIT_TEXT = 0x10;
const BLACK = { rgb: '000000' };
const ON = 4;                              // of the line of an axis: the axis is there, even if its line is not drawn

// `other` is the axis that stands on this one.
export function writeAxis(target: AxisTarget, axis: Axis, kind: number, other: Axis | undefined, wall: Wall | undefined): void {
  const { records, styles, automatic } = target;
  const {
    hidden, majorGridlines, minorGridlines, majorTicks = 'cross', minorTicks = 'none', labels = 'nextTo', format, formatLinked,
    body,
  } = axis;
  writeNode(records, C.Axis, (out) => out.u16(kind).zeros(16), (start) => {
    if (axis.type === 'value') writeValues(target, axis, other);
    else writeCategories(target, axis, kind, other);
    if (format && !formatLinked) records.record(C.IFmtRecord, (out) => out.u16(styles.code(format)));
    const font = chartFont(target, automatic.fonts.axis, axis.font), turn = turnOf(body), color = font.color ?? BLACK;
    records.record(C.Tick, (out) => {
      out.u8(TICKS.indexOf(majorTicks)).u8(TICKS.indexOf(minorTicks)).u8(LABELS.indexOf(labels)).u8(1).u32(rgbNumber(color, target))
        .zeros(16);
      out.u16((font.color ? 0 : 1)
        | (turn === undefined ? 0x20 : turn === 255 ? 1 << 2 : turn === 90 ? 2 << 2 : turn === 180 ? 3 << 2 : 0))
        .u16(target.palette.number(font.color, 0x4d)).u16(turn ?? 0);
    });
    records.record(C.FontX, (out) => out.u16(styles.font(font)));
    const line = (what: (typeof LINES)[number], look: ChartLook, flags = 0): void => {
      records.record(C.AxisLine, (out) => out.u16(LINES.indexOf(what)));
      writeLine(target, look.line, flags);
    };
    const own = (look: ShapeLook, given: ChartLook): ChartLook => over(spelled(look), given);
    const shown = hidden ? { line: { fill: { type: 'none' } } } as const : own(automatic.axis, axis);
    line('line', shown, hidden ? 0 : ON);
    if (majorGridlines) line('major', own(automatic.majorGridlines, majorGridlines));
    if (minorGridlines) line('minor', own(automatic.minorGridlines, minorGridlines));
    if (wall) {
      const look = own(kind === 1 ? automatic.floor : automatic.walls, wall);
      line('wall', { line: { fill: { type: 'none' } }, ...look });
      writeArea(target, look.fill, wall.picture && { picture: wall.picture })();
    }
    writeOwnLook(target, start, axis);
    if (majorGridlines) writeOwnLook(target, start, majorGridlines, AXIS_LOOKS.majorGridlines);
    if (minorGridlines) writeOwnLook(target, start, minorGridlines, AXIS_LOOKS.minorGridlines);
    if (wall) writeOwnLook(target, start, wall, AXIS_LOOKS.wall);
    writeOwnText(target, start, axis, font);
    if (axis.type === 'value') writeNewer(records, PROPERTY_OF.valueAxis, { logBase: axis.logBase === 10 ? undefined : axis.logBase });
    else writeNewer(records, PROPERTY_OF.categoryAxis, { singleLevel: axis.singleLevel });
  });
}

function writeValues(
  target: AxisTarget, { min, max, majorUnit, minorUnit, logBase, reversed, displayUnits }: Axis, other: Axis | undefined,
): void {
  const { records } = target, at = other?.crossesAt ?? 'auto';
  const scaled = (value = 0): number => (logBase ? (value > 0 ? Math.log10(value) : 0) : value);
  const cross = at === 'min' ? min : typeof at === 'number' ? at : undefined;
  records.record(C.ValueRange, (out) => {
    for (const value of [min, max, majorUnit, minorUnit, cross]) out.f64(scaled(value));
    out.u16((min === undefined ? 1 : 0) | (max === undefined ? 2 : 0) | (majorUnit === undefined ? 4 : 0)
      | (minorUnit === undefined ? 8 : 0) | (cross === undefined && at !== 'max' ? 0x10 : 0)
      | (logBase ? 0x20 : 0) | (reversed ? 0x40 : 0) | (at === 'max' ? 0x80 : 0) | 0x100);
  });
  if (!displayUnits) return;
  const { unit, label } = displayUnits, place = typeof unit === 'string' ? DISPLAY_UNITS.indexOf(unit) : -1;
  records.record(C.YMult,
    (out) => out.u16(C.YMult).u16(0).u16((place > 0 ? place : 0xffff)).f64(typeof unit === 'number' ? unit : place > 0
      ? DIVISORS[place]! : 1).u16(label ? 2 : 0));
  records.record(START_OBJECT, (out) => out.u16(START_OBJECT).u16(0).u16(UNIT_TEXT).u16(0).u16(0).u16(0));
  const font = chartFont(target, target.automatic.fonts.axisTitle, label?.font);
  writeWrapped(records, (inner) => writeText({ ...target, records: inner }, { look: label ?? {}, font, link: [UNITS] }));
  records.record(END_OBJECT, (out) => out.u16(END_OBJECT).u16(0).u16(UNIT_TEXT).zeros(6));
}
const DIVISORS = [1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e12];

function writeCategories({ records }: AxisTarget, axis: Axis, kind: number, other: Axis | undefined): void {
  const {
    type, min, max, majorUnit, minorUnit, majorTimeUnit = 'days', minorTimeUnit = 'days', baseTimeUnit, labelEvery, tickEvery = 1,
    reversed, auto, labelOffset = 100, labelAlign = 'center',
  } = axis;
  const at = other?.crossesAt ?? 'auto', cross = typeof at === 'number' ? at : undefined;
  const isBetween = other?.betweenCategories !== false, isDate = type === 'date';
  const whole = (value = 0): number => Math.max(0, Math.min(0xffff, Math.round(value)));
  const every = (value: number): number => Math.max(1, Math.min(31999, Math.round(value)));
  const dated = (value: number | undefined): number | undefined => (value !== undefined && isDate ? countOf(value, baseTimeUnit) : value);
  records.record(C.CatSerRange, (out) => {
    out.u16(kind === 2 ? 0 : every(cross === undefined ? 1 : isDate ? cross - (min ?? 0) + 1 : cross)).u16(every(labelEvery ?? 1))
      .u16(every(tickEvery)).u16((isBetween ? 1 : 0) | (at === 'max' ? 2 : 0) | (reversed ? 4 : 0));
  });
  if (kind === 2) return;
  records.record(C.AxcExt, (out) => {
    out.u16(whole(dated(min))).u16(whole(dated(max))).u16(whole(majorUnit ?? 1)).u16(TIME_UNITS.indexOf(majorTimeUnit))
      .u16(whole(minorUnit ?? 1)).u16(TIME_UNITS.indexOf(minorTimeUnit));
    out.u16(TIME_UNITS.indexOf(baseTimeUnit ?? 'days')).u16(whole(cross));       // which is a day all the same
    out.u16((min === undefined ? 1 : 0) | (max === undefined ? 2 : 0) | (majorUnit === undefined ? 4 : 0)
      | (minorUnit === undefined ? 8 : 0) | (isDate ? 0x10 : 0) | (baseTimeUnit ? 0 : 0x20) | (cross === undefined ? 0x40 : 0)
      | (auto ? 0x80 : 0));
  });
  records.record(C.CatLab,
    (out) => out.u16(C.CatLab).u16(0).u16(Math.round(labelOffset)).u16(['', 'left', 'center', 'right'].indexOf(labelAlign))
      .u16(labelEvery === undefined ? 1 : 0).u16(0));
}

export const writeAxisTitle = (target: AxisTarget, title: ChartTitle, what: number, isUp: boolean): void => {
  const { fonts } = target.automatic, turned = title.body || !isUp ? title : { ...title, body: { rotation: -90 } };
  writeText(target, { look: turned, font: chartFont(target, fonts.axisTitle, title.font), link: [what] });
};
