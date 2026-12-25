// Titles, labels and the legend as records: the opposite of titles.ts.
import type { ChartData, ChartTitle, DataLabel, LabelLook, Legend, ManualLayout } from '../../../core/chart/model.ts';
import type { CharacterProps } from '../../../core/text/properties.ts';
import type { RichText } from '../../../core/text/text.ts';
import type { Theme } from '../../../core/drawing/theme.ts';
import type { CellFont } from '../../model.ts';
import { future, type StyleTable } from '../write/styles.ts';
import { fontOf, named, richString, withNames } from '../write/strings.ts';
import { writeLong, writeShort } from '../../../core/ole/biff/text.ts';
import { PARTS } from '../../../core/ole/chart/looks.ts';
import { C } from '../../../core/ole/chart/records.ts';
import { LINKED } from '../../../core/ole/chart/read.ts';
import {
  AUTO_COLOR, AUTO_TEXT, CATEGORY_AXIS, DELETED, FREE, LABEL, LABEL_AND_PERCENT, PERCENT, POINTS, POSITIONS, SHOW_KEY, SHOW_VALUE,
  SIDES, SIZES, TITLE, VALUE_AXIS,
} from '../../../core/ole/chart/titles.ts';
import { rgbNumber, turnOf, writeFrame, writeLayout, writeNode, type LookTarget } from './write-looks.ts';

export interface TextTarget extends LookTarget {
  readonly styles: StyleTable;
  readonly theme: Theme;
  readonly font: CellFont;                 // of all text that does not say
  readonly size: { readonly width: number; readonly height: number }; // of the chart
  // see core/ole/chart/titles.ts
  readonly along?: { readonly width: number; readonly height: number; readonly isTurned: boolean } | undefined;
  reference(data: ChartData | undefined): Uint8Array | undefined; // the tokens of its formula
}

const BLACK = { rgb: '000000' }, BETWEEN = 2, OF_CHART = 5, LITERAL = 1, BY_HAND = 10, MOST_RUNS = 256, LONGEST = 255;

export const chartFont = ({ theme, font }: TextTarget, ...props: readonly (CharacterProps | undefined)[]): CellFont =>
  props.reduce<CellFont>((base, one) => (one ? fontOf(named(one, theme), base) : base), font);

// Pos: a corner and a size, whose meaning the modes say.
export const writePlace = (
  { records }: LookTarget, [x, y, width, height]: readonly [number, number, number, number], from = BETWEEN,
): void =>
  records.record(C.Pos, (out) => {
    out.u16(from).u16(BETWEEN);
    for (const value of [x, y, width, height]) out.u32(Math.round(value));
  });

// BRAI: what data is of, where it is, and the format of its numbers if that is not the cells'.
export function writeSource(target: TextTarget, kind: number, data: ChartData | undefined, format?: string): void {
  const { records, styles } = target, tokens = target.reference(data);
  records.record(C.BRAI,
    (out) => out.u8(kind).u8(tokens ? LINKED : LITERAL).u16(format ? 1 : 0).u16(format ? styles.code(format) : 0)
      .u16(tokens?.length ?? 0).bytes(tokens ?? []));
}
export const writeName = ({ records }: LookTarget, text: string): void => {
  if (text) records.record(C.SeriesText, (out) => writeShort(out.u16(0), text.slice(0, LONGEST)));
};

// How far a text was moved, as Pos has it: a title in parts of the chart, the others in thousandths of the axes.
function moveOf(
  layout: ManualLayout | undefined, link: number | undefined, { along }: TextTarget,
): readonly [x: number, y: number] {
  if (!layout || layout.xEdge || layout.yEdge) return [0, 0];
  const { x = 0, y = 0 } = layout, up = link === POINTS ? -1 : 1;
  if (link === TITLE) return [Math.round(x * PARTS), Math.round(y * PARTS)];
  if (!along?.width || !along.height || (link !== POINTS && link !== VALUE_AXIS && link !== CATEGORY_AXIS)) return [0, 0];
  const across = (x * 1000) / along.width, down = (y * 1000) / along.height;
  return along.isTurned ? [Math.round(-down), Math.round(across * up)] : [Math.round(across), Math.round(-down * up)];
}

interface TextParts {
  readonly look: ChartTitle | DataLabel;
  readonly font: CellFont;
  readonly flags?: number;
  readonly position?: number;
  readonly format?: string | undefined;
  readonly link?: readonly [what: number, first?: number, second?: number];
  readonly contents?: LabelLook;
  readonly text?: RichText | undefined;
}

export function writeText(
  target: TextTarget, { look, font, flags = 0, position = 0, format, link, contents, text = look.text }: TextParts,
): void {
  const { records, styles, theme } = target, { source, layout, body, paragraph, fill, line } = look, turn = turnOf(body);
  const color = font.color ?? BLACK;
  const moved = moveOf(layout, link?.[0], target), isMoved = link?.[0] === POINTS && (moved[0] !== 0 || moved[1] !== 0);
  const across = paragraph?.align === 'right' ? 3 : paragraph?.align === 'left' ? 1 : 2;
  const cached = source?.values.find((value) => value !== null);
  const own = text && !source ? richString(withNames(text, theme), font, (one) => styles.font(one), LONGEST) : undefined;
  const runs = own?.runs?.slice(0, MOST_RUNS - 2) ?? [];
  writeNode(records, C.Text, (out) => {
    out.u8(across).u8(2).u16(1).u32(rgbNumber(color, target)).zeros(16).u16(flags | (font.color ? 0 : AUTO_COLOR)
      | (own || source ? 0 : AUTO_TEXT));
    out.u16(target.palette.number(font.color, 0x4d)).u16(isMoved ? BY_HAND : position).u16(turn ?? 0);
  }, () => {
    writePlace(target, [...moved, 0, 0]);
    records.record(C.FontX, (out) => out.u16(styles.font(font)));
    if (runs.length) {
      const all: (readonly [number, number])[] = [...(runs[0]![0] ? [[0, styles.font(font)] as const] : []), ...runs];
      while (all.length < 3) all.push([own!.text.length, styles.font(font)]);
      records.record(C.AlRuns, (out) => { out.u16(all.length); for (const [at, number] of all) out.u16(at).u16(number); });
    }
    writeSource(target, 0, source, format);
    writeName(target, own?.text ?? (cached === undefined ? '' : String(cached)));
    if (fill || line) writeFrame(target, look);
    if (link) records.record(C.ObjectLink, (out) => out.u16(link[0]).u16(link[1] ?? 0).u16(link[2] ?? 0));
    if (contents) {
      const { showSeries, showCategory, showValue, showPercent, showSize, separator = '' } = contents;
      const bits = (showSeries ? 1 : 0) | (showCategory ? 2 : 0) | (showValue ? 4 : 0) | (showPercent ? 8 : 0)
        | (showSize ? 16 : 0);
      future(records, C.DataLabExtContents, (out) => (separator ? writeLong(out.u16(bits), separator) : out.u16(bits).u16(0)));
    }
    if (layout) {
      future(records, C.CrtLayout12,
        (out) => writeLayout(out.u32((moved[0] ^ moved[1] ^ (isMoved ? 1 : 0)) >>> 0).u16(0), layout));
    }
  });
}

// The labels of a series or, at `point`, of one of its points.
export function writeLabel(
  target: TextTarget, label: DataLabel, link: readonly [what: number, series: number, point: number], usual: LabelLook = {},
): void {
  const all = { ...usual, ...label }, { hidden } = label;
  const {
    showValue, showCategory, showPercent, showSize, showLegendKey, position, format, formatLinked, showSeries, separator,
  } = all;
  const flags = (hidden ? DELETED : 0) | (showLegendKey ? SHOW_KEY : 0) | (showValue ? SHOW_VALUE : 0)
    | (showCategory ? LABEL : 0) | (showPercent ? PERCENT : 0) | (showSize ? SIZES : 0)
    | (showCategory && showPercent ? LABEL_AND_PERCENT : 0);
  writeText(target, {
    look: all, font: chartFont(target, all.font), flags, position: position ? POSITIONS.indexOf(position) : 0,
    format: formatLinked ? undefined : format, link,
    ...((showSeries || separator !== undefined) && { contents: all }),
  });
}

// In a series' look: which labels there are, for programs that go by that.
export function writeAttached(
  { records }: LookTarget, { showValue, showPercent, showCategory, showSize, showSeries }: LabelLook,
): void {
  records.record(C.AttachedLabel, (out) => out.u16(
    (showValue ? 1 : 0) | (showPercent && !showCategory ? 2 : 0) | (showPercent && showCategory ? 4 : 0)
      | (showCategory ? 0x10 : 0) | (showSize ? 0x20 : 0) | (showSeries ? 0x40 : 0),
  ));
}

export function writeLegend(target: TextTarget, legend: Legend, inTable = false): void {
  const { records } = target, { position = 'right', layout, font } = legend;
  const isFree = layout?.x !== undefined && layout.y !== undefined, side = SIDES.indexOf(position);
  const isTall = position !== 'top' && position !== 'bottom';
  const { x = 0, y = 0, width = 0.2, height = 0.2, rightEdge, bottomEdge } = layout ?? {};
  const parts = (part: number): number => Math.max(0, Math.round(part * PARTS));
  const place = isFree
    ? [parts(x), parts(y), parts(rightEdge ? width - x : width), parts(bottomEdge ? height - y : height)] as const
    : [3400, 1700, 500, 600] as const;
  writeNode(records, C.Legend, (out) => {
    for (const value of place) out.u32(value);
    out.u8(isFree ? FREE : side).u8(1).u16((isFree ? 0 : 0x0f) | (isTall ? 0x10 : 0) | (inTable ? 0x20 : 0));
  }, () => {
    writePlace(target, [place[0], place[1], 0, 0], OF_CHART);
    writeText(target, { look: {}, font: chartFont(target, font), flags: 0x20 });
    writeFrame(target, legend, !isFree);
    // It is believed only if this fits what is above
    const pixels = (size: number, part: number): number => Math.trunc((part / PARTS) * Math.trunc((size * 96) / 72));
    if (isFree) {
      future(records, C.CrtLayout12,
        (out) => writeLayout(out.u32((place[0] ^ place[1] ^ pixels(target.size.width, place[2]) ^ pixels(target.size.height,
          place[3])) >>> 0).u16(3 << 1), layout));
    }
  });
}
