// Titles, labels and the legend as records: the opposite of titles.ts.
import type { ChartData, ChartTitle, DataLabel, LabelLook, Legend, Plot } from '../../../core/chart/model.ts';
import type { CharacterProps } from '../../../core/text/properties.ts';
import type { RichText } from '../../../core/text/text.ts';
import type { Theme } from '../../../core/drawing/theme.ts';
import type { CellFont } from '../../model.ts';
import { future, type StyleTable } from '../write/styles.ts';
import { fontOf, named, richString, withNames } from '../write/strings.ts';
import { writeLong, writeShort } from '../../../core/ole/biff/text.ts';
import { PARTS } from '../../../core/ole/chart/looks.ts';
import { offsetsOf, type PlotSpace } from '../../../core/ole/chart/moves.ts';
import { C, POINTS } from '../../../core/ole/chart/records.ts';
import { LINKED } from '../../../core/ole/chart/read.ts';
import {
  AUTO_COLOR, AUTO_TEXT, DELETED, FREE, LABEL, LABEL_AND_PERCENT, PERCENT, POSITIONS, SHOW_KEY, SHOW_VALUE, SIDES, SIZES,
} from '../../../core/ole/chart/titles.ts';
import { writeOwnRich, writeOwnText } from './write-newer.ts';
import { PROPERTY_OF, rgbNumber, turnOf, writeFrame, writeLayout, writeNewer, writeNode, type LookTarget } from './write-looks.ts';

export interface TextTarget extends LookTarget {
  readonly styles: StyleTable;
  readonly theme: Theme;
  readonly font: CellFont;                 // of all text that does not say
  readonly size: { readonly width: number; readonly height: number }; // of the chart
  readonly space?: PlotSpace;              // which texts are moved by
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

// BRAI: what data is of, where it is, and the format of its numbers: its own, with a bit, or that of the cells.
export function writeSource(target: TextTarget, kind: number, data: ChartData | undefined, own?: string): void {
  const { records, styles } = target, tokens = target.reference(data), format = own ?? data?.format;
  records.record(C.BRAI,
    (out) => out.u8(kind).u8(tokens ? LINKED : LITERAL).u16(own ? 1 : 0).u16(format ? styles.code(format) : 0)
      .u16(tokens?.length ?? 0).bytes(tokens ?? []));
}
export const writeName = ({ records }: LookTarget, text: string): void => {
  if (text) records.record(C.SeriesText, (out) => writeShort(out.u16(0), text.slice(0, LONGEST)));
};

interface TextParts {
  readonly look: ChartTitle | DataLabel;
  readonly font: CellFont;
  readonly flags?: number;
  readonly position?: number;
  readonly format?: string | undefined;
  readonly link?: readonly [what: number, first?: number, second?: number];
  readonly contents?: { readonly bits: number; readonly separator?: string | undefined };
  readonly text?: RichText | undefined;
}

export function writeText(
  target: TextTarget, { look, font, flags = 0, position = 0, format, link, contents, text = look.text }: TextParts,
): void {
  const { records, styles, theme } = target, { source, layout, body, paragraph, fill, line } = look, turn = turnOf(body);
  const color = font.color ?? BLACK;
  const moved = offsetsOf(link?.[0] ?? 0, layout, target.space), isMoved = link?.[0] === POINTS && (moved[0] !== 0 || moved[1] !== 0);
  const across = paragraph?.align === 'right' ? 3 : paragraph?.align === 'left' ? 1 : 2;
  const cached = source?.values.find((value) => value !== null);
  const own = text && !source ? richString(withNames(text, theme), font, (one) => styles.font(one), { most: LONGEST }) : undefined;
  const runs = own?.runs?.slice(0, MOST_RUNS - 2) ?? [];
  writeNode(records, C.Text, (out) => {
    out.u8(across).u8(2).u16(1).u32(rgbNumber(color, target)).zeros(16).u16(flags | (font.color ? 0 : AUTO_COLOR)
      | (own || source ? 0 : AUTO_TEXT));
    out.u16(target.palette.number(font.color, 0x4d)).u16(isMoved ? BY_HAND : position).u16(turn ?? 0);
  }, (start) => {
    writePlace(target, [...moved, 0, 0]);
    records.record(C.FontX, (out) => out.u16(styles.font(font)));
    if (runs.length) {
      const all: (readonly [number, number])[] = [...(runs[0]![0] ? [[0, styles.font(font)] as const] : []), ...runs];
      while (all.length < 3) all.push([own!.text.length, styles.font(font)]);
      records.record(C.AlRuns, (out) => { out.u16(all.length); for (const [at, number] of all) out.u16(at).u16(number); });
    }
    writeSource(target, 0, source, format);
    writeName(target, own?.text ?? (cached === undefined ? '' : String(cached)));
    if (fill || line) writeFrame(target, look, look);
    if (link) records.record(C.ObjectLink, (out) => out.u16(link[0]).u16(link[1] ?? 0).u16(link[2] ?? 0));
    if (contents) {
      const { bits, separator = '' } = contents;
      future(records, C.DataLabExtContents, (out) => (separator ? writeLong(out.u16(bits), separator) : out.u16(bits).u16(0)));
    }
    if (layout) {
      future(records, C.CrtLayout12,
        (out) => writeLayout(out.u32((moved[0] ^ moved[1] ^ (isMoved ? 1 : 0)) >>> 0).u16(0), layout));
    }
    if (!own || !text || !writeOwnRich(target, start, text, look, own.text.length)) writeOwnText(target, start, look, font);
    writeNewer(records, PROPERTY_OF.text, { overlay: 'overlay' in look && look.overlay });
  });
}

const ROUND: ReadonlySet<Plot['type']> = new Set(['pie', 'doughnut', 'ofPie']);
export const isRound = ({ type }: Plot): boolean => ROUND.has(type);
const isArea = ({ type, radarStyle }: Plot): boolean => type === 'area' || (type === 'radar' && radarStyle === 'filled');

// What labels show, three times, as Excel 2021 writes it. `flags` are for the oldest programs, which show one thing, or category and percent
// of a pie; Excel goes by them where `contents` do not say more. `attached` has a bit for each, and one more for that pair: without the
// bit for percent beside it the file is not opened. Percent is of pies only, elsewhere it is the value; and the name that an area shows
// is that of the series.
interface Shown { readonly flags: number; readonly attached: number; readonly contents: number; readonly isSaid: boolean }
function shownOf(look: LabelLook, plot: Plot): Shown {
  const { showCategory: category = false, showSeries: series = false } = look, round = isRound(plot), area = isArea(plot);
  const percent = round && look.showPercent === true, value = look.showValue === true || (!round && look.showPercent === true);
  const size = plot.type === 'bubble' && look.showSize === true, name = area ? series : category;
  const isPair = percent && category && !value && !series, count = [category, series, value, percent, size].filter(Boolean).length;
  const flags = isPair ? LABEL | PERCENT | LABEL_AND_PERCENT : percent ? PERCENT : value ? SHOW_VALUE : name ? LABEL : size ? SIZES : 0;
  return {
    flags, isSaid: !count || isPair || (count === 1 && flags !== 0),
    attached: (value ? 1 : 0) | (percent ? 2 : 0) | (percent && category ? 4 : 0) | (name ? 0x10 : 0) | (size ? 0x20 : 0) | (series && !area ? 0x40 : 0),
    contents: (series ? 1 : 0) | (category ? 2 : 0) | (value ? 4 : 0) | (percent ? 8 : 0) | (size ? 16 : 0),
  };
}

// The labels of a series or, at `point`, of one of its points.
export function writeLabel(
  target: TextTarget, plot: Plot, label: DataLabel, link: readonly [what: number, series: number, point: number], usual: LabelLook = {},
): void {
  const all = { ...usual, ...label }, { hidden } = label;
  const { showLegendKey, position, format, formatLinked, separator } = all, shown = shownOf(all, plot);
  const flags = (hidden ? DELETED : 0) | (showLegendKey ? SHOW_KEY : 0) | shown.flags;
  writeText(target, {
    look: all, font: chartFont(target, all.font), flags, position: position ? POSITIONS.indexOf(position) : 0,
    format: formatLinked ? undefined : format, link,
    ...((!shown.isSaid || separator !== undefined) && { contents: { bits: shown.contents, separator } }),
  });
}

// In a series' look: which labels there are, for programs that go by that.
export function writeAttached({ records }: LookTarget, labels: LabelLook, plot: Plot): void {
  const { attached } = shownOf(labels, plot);
  if (attached) records.record(C.AttachedLabel, (out) => out.u16(attached));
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
    // Excel does not open a file whose second bit is not set, which is to be ignored
    out.u8(isFree ? FREE : side).u8(1).u16((isFree ? 2 : 0x0f) | (isTall ? 0x10 : 0) | (inTable ? 0x20 : 0));
  }, () => {
    writePlace(target, [place[0], place[1], 0, 0], OF_CHART);
    const own = font && { font }, shown = chartFont(target, font);
    writeText(target, { look: own ?? {}, font: shown, flags: 0x20 });
    writeFrame(target, legend, legend, !isFree);
    // It is believed only if this fits what is above
    const pixels = (size: number, part: number): number => Math.trunc((part / PARTS) * Math.trunc((size * 96) / 72));
    if (isFree) {
      future(records, C.CrtLayout12,
        (out) => writeLayout(out.u32((place[0] ^ place[1] ^ pixels(target.size.width, place[2]) ^ pixels(target.size.height,
          place[3])) >>> 0).u16(side << 1), layout));
    }
    writeOwnText(target, undefined, own ?? {}, shown);
    writeNewer(records, PROPERTY_OF.legend, { overlay: legend.overlay });
  });
}
