// The labels at the points of a series: what they say and where they go.
import type { TextField } from '../../drawing/model.ts';
import type { Point } from '../../drawing/geometry/path.ts';
import { rectPath, type Item, type Rect } from '../../paint/scene.ts';
import type { CharacterProps } from '../../text/properties.ts';
import { isParagraph, type Embed, type RichText } from '../../text/text.ts';
import type { ChartLook, DataLabel, DataLabels, LabelLook, LabelPosition } from '../model.ts';
import { BARS } from './bars.ts';
import { categoryText, isPercent, nameOf, valueText, type PointView, type SeriesView } from './data.ts';
import { combine, draw, ofLook, segment, tagged, type Kit } from './look.ts';
import { numberText } from './number.ts';
import { fillLook, lineLook } from './series-look.ts';
import { angleOf, fontOf, layoutLabel, lineHeight, longestWord, turned, type Label } from './text.ts';
import { painted } from './texts.ts';

// A point as labels see it: the box it is drawn in, the direction in which its value grows, and where a label goes that
// does not say.
export interface Mark {
  readonly view: SeriesView;
  readonly point: PointView;
  readonly box: Rect;
  readonly grows: 'up' | 'down' | 'left' | 'right';
  readonly usual: LabelPosition;
}

export interface PointLabel {
  readonly look: DataLabel;
  readonly label: Label;                   // with its insets, turned
}

export const INSETS = { insetLeft: 3, insetTop: 1.5, insetRight: 3, insetBottom: 1.5 };
const NONE = { insetLeft: 0, insetTop: 0, insetRight: 0, insetBottom: 0 };
const CONTENTS = ['showValue', 'showCategory', 'showSeries', 'showPercent', 'showSize', 'showLegendKey', 'showRange'] as const;
const WIDEST = 0.25, NARROWEST = 60;       // of the chart, and points
const KEY = { before: 0.293, side: 0.45, room: 1.173 }; // lines: the square of the legend in a label

export const labelsOf = ({ series, plot: { plot } }: SeriesView): DataLabels | undefined => series.labels ?? plot.labels;

// How labels look, before it is known what they say.
interface Frame {
  readonly look: DataLabel;
  readonly inset: typeof INSETS;
  readonly width: number;                  // the most there is for its lines
  readonly font: CharacterProps;
}

function frameOf(view: SeriesView, all: DataLabels, single: DataLabel | undefined, kit: Kit): Frame {
  const { points: _, leaderLines: __, range: ___, ...general } = all;
  const { showValue: _a, showCategory: _b, showSeries: _c, showPercent: _d, showSize: _e, showLegendKey: _f, showRange: _g, ...rest } = general;
  const says = single && (single.text || single.source || CONTENTS.some((key) => single[key] !== undefined)); // what it shows is said in full, or as for the others
  const look: DataLabel = single ? { ...(says ? rest : general), ...single, ...(general.body && { body: { ...general.body, ...single.body } }), font: fontOf(general.font, single.font) } : general;
  const { body = {}, layout } = look, inset = { ...(kit.auto.measures.inset ? INSETS : NONE), ...definedInsets(body) };
  const width = layout?.width !== undefined ? Math.max(layout.width * kit.width - inset.insetLeft - inset.insetRight, 4) : body.wrap === false ? Infinity : Math.max(kit.width * WIDEST, NARROWEST);
  return { look, inset, width, font: fontOf(kit.font, view.plot.plot.type === 'funnel' ? { color: { theme: 'bg1' } } : kit.auto.fonts.label, look.font) };
}

const shared = new WeakMap<SeriesView, Frame>(); // of all labels that have nothing of their own. Views are made for one painting

function sharedFrame(view: SeriesView, all: DataLabels, kit: Kit): Frame {
  let frame = shared.get(view);
  if (!frame) shared.set(view, frame = frameOf(view, all, undefined, kit));
  return frame;
}

// What the label of a point says and how it looks. `share` is its part of the whole, in pies; `most` how wide
// it should be at most, if its words allow that.
export function pointLabel(view: SeriesView, point: PointView, kit: Kit, share?: number, most?: number): PointLabel | undefined {
  const all = labelsOf(view), single = all?.points?.[point.index];
  if (!all || (single ? single.hidden : all.hidden)) return undefined;
  const { look: merged, inset, width, font } = single ? frameOf(view, all, single, kit) : sharedFrame(view, all, kit);
  const said = saidBy(merged, all, view, point, share, kit);
  if (!said) return undefined;

  const words = most === undefined ? 0 : typeof said === 'string' ? longestWord([said], font, kit.environment) : width;
  const text = layoutLabel(said, font, kit.environment, {
    width: Math.min(width, Math.max((most ?? Infinity) - inset.insetLeft - inset.insetRight, words)), ...(merged.paragraph && { paragraph: merged.paragraph }), field: (field) => fieldText(field, all, view, point, share, merged, kit),
  });
  const line = merged.showLegendKey ? lineHeight(font, kit.environment) : 0, key = KEY.room * line;
  const label: Label = {
    width: text.width + key + inset.insetLeft + inset.insetRight, height: text.height + inset.insetTop + inset.insetBottom,
    paint(x, y) {
      const left = x + inset.insetLeft, side = KEY.side * line, box = { x: left + KEY.before * line, y: y + (this.height - side) / 2, width: side, height: side };
      return [...(key ? keyOf(view, point, box, kit) : []), ...painted(text, left + key, y + inset.insetTop, said, font)];
    },
  };
  return { look: merged, label: turned(label, angleOf(merged) ?? 0) };
}

const definedInsets = (body: NonNullable<LabelLook['body']>): Partial<Record<keyof typeof INSETS, number>> =>
  Object.fromEntries(Object.keys(INSETS).flatMap((key) => { const value = body[key as keyof typeof INSETS]; return value === undefined ? [] : [[key, value]]; }));

const keyOf = (view: SeriesView, point: PointView, box: Rect, kit: Kit): Item[] => (view.plot.plot.type === 'line' || view.plot.plot.type === 'scatter'
  ? draw(kit, segment(box.x, box.y + box.height / 2, box.x + box.width, box.y + box.height / 2), lineLook(view, point.index, kit), { fill: false })
  : draw(kit, rectPath(box), fillLook(view, point.index, kit), { box }));

const isText = (text: RichText | undefined): text is RichText => text?.blocks.some((block) => isParagraph(block) && block.content.length > 0) ?? false;

function saidBy(look: DataLabel, all: DataLabels, view: SeriesView, point: PointView, share: number | undefined, kit: Kit): string | RichText | undefined {
  if (isText(look.text)) return look.text;
  const linked = look.source?.values.find((value) => value !== null);
  if (linked !== undefined && linked !== null) return String(linked);
  const parts = [
    look.showRange && rangeText(all, point), look.showSeries && nameOf(view.series), look.showCategory && categoryOf(view, point, kit),
    look.showValue && valueOf(look, view, point, kit), look.showPercent && share !== undefined && percentOf(look, share, kit),
    look.showSize && point.size !== undefined && valueText(view.series.sizes, point.index, look.formatLinked ? undefined : look.format, kit.environment),
  ].filter((part): part is string => typeof part === 'string' && part !== '');
  const isPart = look.showCategory && look.showPercent && parts.length === 2 && share !== undefined;
  return parts.length ? parts.join(look.separator ?? (isPart ? '\n' : ', ')) : look.showLegendKey ? ' ' : undefined;
}

const rangeText = ({ range }: DataLabels, { index }: PointView): string => String(range?.values[index] ?? '');

function categoryOf({ series, plot }: SeriesView, { index, at }: PointView, { environment, chart: { date1904 } }: Kit): string {
  if (plot.plot.type === 'scatter' || plot.plot.type === 'bubble') return series.categories?.values.length ? valueText(series.categories, index, undefined, environment, date1904) : String(at);
  return categoryText(plot.categories, index, undefined, environment, date1904);
}

const valueOf = ({ format, formatLinked, showPercent }: DataLabel, { series: { values } }: SeriesView, { index }: PointView, { environment, chart: { date1904 } }: Kit): string =>
  valueText(values, index, formatLinked || (showPercent && format?.includes('%')) ? undefined : format, environment, date1904);

const percentOf = ({ format, formatLinked }: DataLabel, share: number, { environment }: Kit): string => numberText(share, !formatLinked && format?.includes('%') ? format : '0%', environment);

function fieldText({ field, text }: TextField & Embed, all: DataLabels, view: SeriesView, point: PointView, share: number | undefined, look: DataLabel, kit: Kit): string {
  switch (field) {
    case 'VALUE': case 'YVALUE': return valueOf(look, view, point, kit);
    case 'CATEGORYNAME': case 'XVALUE': return categoryOf(view, point, kit);
    case 'SERIESNAME': return nameOf(view.series);
    case 'PERCENTAGE': return share === undefined ? text : percentOf(look, share, kit);
    case 'BUBBLESIZE': return valueText(view.series.sizes, point.index, undefined, kit.environment);
    case 'CELLRANGE': return all.range ? rangeText(all, point) : text;
    default: return text;
  }
}

// ---- places ----

export function placeOf({ box, grows }: Pick<Mark, 'box' | 'grows'>, position: LabelPosition, { width, height }: Label, beside: number): Point {
  const cx = box.x + (box.width - width) / 2, cy = box.y + (box.height - height) / 2;
  const left = box.x - width - beside, right = box.x + box.width + beside, above = box.y - height - beside, below = box.y + box.height + beside;
  const start = box.x + beside, end = box.x + box.width - width - beside, top = box.y + beside, bottom = box.y + box.height - height - beside;
  switch (position) {
    case 'left': return [left, cy];
    case 'right': return [right, cy];
    case 'top': return [cx, above];
    case 'bottom': return [cx, below];
    case 'outsideEnd': return grows === 'up' ? [cx, above] : grows === 'down' ? [cx, below] : [grows === 'left' ? left : right, cy];
    case 'insideEnd': return grows === 'up' ? [cx, top] : grows === 'down' ? [cx, bottom] : [grows === 'left' ? start : end, cy];
    case 'insideBase': return grows === 'up' ? [cx, bottom] : grows === 'down' ? [cx, top] : [grows === 'left' ? end : start, cy];
    default: return [cx, cy];
  }
}

export const placeLabel = (mark: Mark, position: LabelPosition | undefined, label: Label, kit: Kit): Point => placeOf(mark, position ?? mark.usual, label, kit.auto.measures.besideMark);

export function drawLabels(marks: readonly Mark[], kit: Kit): Item[] {
  return marks.flatMap((mark) => {
    const { max = Infinity } = mark.view.plot.valueAxis ?? {};
    if (kit.chart.labelsOverMax === false && mark.point.to > max) return [];
    const found = pointLabel(mark.view, mark.point, kit);
    if (!found) return [];
    const { label, look } = found, usual = kit.rules.placeLabel(mark, look.position, label, kit);
    return paintLabel(found, usual, mark, () => [mark.box.x + mark.box.width / 2, mark.box.y + mark.box.height / 2], kit);
  });
}

// `usual` is where the label would be, `leads` what a line leads to if it was moved away from there.
export function paintLabel({ look, label }: PointLabel, usual: readonly [number, number], { view, point }: Pick<Mark, 'view' | 'point'>, leads: (box: Rect) => Point | undefined, kit: Kit): Item[] {
  const { layout } = look, moved = layout && ((layout.x ?? 0) !== 0 || (layout.y ?? 0) !== 0);
  const x = usual[0] + (layout?.x ?? 0) * kit.width, y = usual[1] + (layout?.y ?? 0) * kit.height;
  const box = { x: Math.min(Math.max(x, 0), Math.max(kit.width - label.width, 0)), y: Math.min(Math.max(y, 0), Math.max(kit.height - label.height, 0)), width: label.width, height: label.height };
  const leader = labelsOf(view)?.leaderLines, at = moved && leader ? leads(box) : undefined;
  return [
    ...(at && leader ? leaderLine(box, at, leader, kit) : []),
    ...tagged([...draw(kit, rectPath(box), ownLook(look), { box }), ...label.paint(box.x, box.y)], { element: 'label', series: view.index, point: point.index }),
  ];
}

const ownLook = ofLook((look) => combine({}, look));

const FAR = 8; // a label this near needs no line

export function leaderLine({ x, y, width, height }: Rect, [px, py]: readonly [number, number], own: ChartLook, kit: Kit): Item[] {
  const tx = Math.min(Math.max(px, x), x + width), ty = Math.min(Math.max(py, y), y + height);
  if (Math.hypot(tx - px, ty - py) < FAR) return [];
  const beside = px < x || px > x + width;   // it ends at the middle of the side that faces the point
  return draw(kit, segment(px, py, tx, beside ? y + height / 2 : ty), combine(kit.auto.lines, own), { fill: false });
}

// The usual place of a label by the kind of chart.
export function usualPosition({ plot: { plot } }: SeriesView): LabelPosition {
  if (plot.type === 'bar') return plot.threeD ? 'insideEnd' : plot.grouping === 'stacked' || isPercent(plot) ? 'center' : 'outsideEnd';
  if (plot.type === 'funnel') return 'center';
  if (BARS.has(plot.type)) return 'outsideEnd';
  return plot.type === 'area' ? 'center' : 'right';
}
