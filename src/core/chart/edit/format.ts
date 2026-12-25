// What single parts of a chart look like, whatever they are: colors, lines, effects, letters. Also taking a part away, and
// putting it elsewhere.
import type { Path, Edit } from '../../document/op.ts';
import type { Drawing, Effects, Fill, Line, TextBody } from '../../drawing/model.ts';
import type { Draft } from '../../drawing/edit/draft.ts';
import { copies } from '../../drawing/edit/ids.ts';
import type { CharacterProps, ParagraphProps } from '../../text/properties.ts';
import { inlineLength, isEmpty, isParagraph, textLength, type RichText } from '../../text/text.ts';
import type { Delta } from '../../text/delta.ts';
import type { Color } from '../../color.ts';
import type { Rect } from '../../paint/scene.ts';
import { gray, lineOf, seriesColor, SMALL } from '../create.ts';
import { isNewer } from '../paint/newer.ts';
import type { Chart, ChartShape, ChartTitle, DataLabels, ManualLayout, Marker, Plot, Series } from '../model.ts';
import { colorOf, recolored } from './colors.ts';
import { onChart, orNothing, touched, type Change, type ChartPart, type ChartSelection } from './context.ts';
import { pathOf } from './elements.ts';
import { inBranch, isLined, isTree, plotOf } from './points.ts';
import { dropSeries, followLegend } from './series.ts';

// null makes it automatic again. What is not named stays.
export interface PartLook {
  readonly fill?: Fill | null;
  readonly line?: Change<Line> | null;
  readonly effects?: Change<Effects> | null;
  readonly marker?: Change<Marker> | null;               // of series and their points
  readonly font?: Change<CharacterProps> | null;
  readonly paragraph?: Change<ParagraphProps> | null;
  readonly body?: Change<TextBody> | null;               // `rotation` turns it
}

const LETTERS = ['font', 'paragraph', 'body'] as const;

// ---- letters ----

// Everything in a chart that has letters, but for the chart itself.
export function* lettered({ title, legend, dataTable, axes, series, plots }: Chart): Generator<Path> {
  if (title) yield ['title'];
  if (legend) yield ['legend'];
  if (dataTable) yield ['dataTable'];
  for (const entry of Object.keys(legend?.entries ?? {})) yield ['legend', 'entries', entry];
  for (const [i, axis] of axes.entries()) {
    yield ['axes', i];
    if (axis.title) yield ['axes', i, 'title'];
    if (axis.displayUnits?.label) yield ['axes', i, 'displayUnits', 'label'];
  }
  for (const [i, { labels, trendlines = [] }] of series.entries()) {
    if (labels) yield ['series', i, 'labels'];
    for (const point of Object.keys(labels?.points ?? {})) yield ['series', i, 'labels', 'points', point];
    for (const [j, { label }] of trendlines.entries()) if (label) yield ['series', i, 'trendlines', j, 'label'];
  }
  for (const [i, { labels }] of plots.entries()) if (labels) yield ['plots', i, 'labels'];
}

// Letters that are written out have formats of their own: those would hide the new one.
function withoutOwn(text: RichText, keys?: readonly string[]): Delta { // absent: all
  const none = (props: object): Readonly<Record<string, null>> | undefined => { const own = Object.keys(props).filter((key) => keys?.includes(key) ?? true); return own.length ? Object.fromEntries(own.map((key) => [key, null])) : undefined; };
  const delta: { readonly retain: number; readonly props?: Readonly<Record<string, null>> }[] = [];
  for (const block of text.blocks) {
    if (!isParagraph(block)) { delta.push({ retain: 1 }); continue; }
    for (const inline of block.content) { const props = none(inline.props); delta.push({ retain: inlineLength(inline), ...(props && { props }) }); }
    const props = none(block.mark ?? {});
    delta.push({ retain: 1, ...(props && { props }) });
  }
  return delta.some(({ props }) => props) ? delta : [];
}

export function setLetters(draft: Draft<unknown>, path: Path, change: Pick<PartLook, 'font' | 'paragraph' | 'body'>): void {
  for (const key of LETTERS) {
    const value = change[key];
    if (value === undefined) continue;
    if (value === null) draft.set([...path, key], undefined);
    else draft.patch([...path, key], orNothing(value));
    if (!isEmpty(draft.get<object>([...path, key]) ?? { some: true })) continue;
    draft.set([...path, key], undefined);
  }
  const text = draft.get<RichText>([...path, 'text']), delta = text && change.font ? withoutOwn(text, Object.keys(change.font)) : [];
  if (delta.length) draft.add({ path: [...path, 'text'], delta });
}

// ---- looks ----

function setLook(draft: Draft<unknown>, path: Path, change: PartLook): void {
  if (change.fill !== undefined) draft.set([...path, 'fill'], change.fill ?? undefined);
  for (const key of ['line', 'effects', 'marker'] as const) {
    const value = change[key];
    if (value === null) draft.set([...path, key], undefined);
    else if (value) draft.patch([...path, key], orNothing(value));
  }
  setLetters(draft, path, change);
}

const LETTERED: ReadonlySet<ChartPart['element']> = new Set(['title', 'legend', 'legendEntry', 'dataTable', 'axis', 'axisTitle', 'axisUnits', 'labels', 'label', 'trendlineLabel']);

// The look of a selected part. That of a series goes for all its points, that of the chart for all letters in it.
export function formatPart(document: unknown, selection: ChartSelection, change: PartLook): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const part = selection.element ?? { element: 'chart' }, path = pathOf(chart, part);
    if (!path) return;
    const { font, paragraph, body, ...look } = change, letters = { ...(font !== undefined && { font }), ...(paragraph !== undefined && { paragraph }), ...(body !== undefined && { body }) };
    if (part.element === 'shape') return formatShape(draft, [...at, ...path], change);
    if (part.element === 'chart') {
      const { marker: _, ...background } = look;
      setLook(draft, [...at, ...path], background);
      if (!font) return;
      setLetters(draft, at, { font });
      const { size, ...others } = font;
      for (const inner of lettered(chart)) setLetters(draft, [...at, ...inner], { font: { ...others, ...(size !== undefined && { size: size && inner[0] === 'title' ? Math.round(size * 12) / 10 : size }) } });
      return;
    }
    if (part.element === 'series') {
      const { marker, ...plain } = look, own = { ...plain, ...(marker !== undefined && takesMarker(chart, part.series) && { marker }) };
      setLook(draft, [...at, ...path], own);
      if (part.point === undefined) dropFromPoints(draft, [...at, ...path, 'points'], own);
      return;
    }
    if (part.element === 'label') ownLabel(draft, at, chart, part.series, part.point);
    if (part.element === 'labels' && !chart.series[part.series]?.labels) return;
    if ((part.element === 'axisTitle' || part.element === 'axisUnits' || part.element === 'title' || part.element === 'dataTable' || part.element === 'legend') && !draft.get([...at, ...path])) return;
    const { marker: _, ...plain } = look;
    setLook(draft, [...at, ...path], LETTERED.has(part.element) ? { ...plain, ...letters } : plain);
    if (part.element === 'labels') dropFromPoints(draft, [...at, ...path, 'points'], { ...plain, ...letters });
  });
}

// A shape on the chart, all of it. Whatever else drawings and their texts have commands for, these do at the path that `pathOf` gives.
function formatShape(draft: Draft<unknown>, path: Path, { font, paragraph, body, marker: _, ...look }: PartLook): void {
  const drawing = draft.get<Drawing>(path)!;
  if (drawing.type !== 'shape' && drawing.type !== 'picture') return;
  setLook(draft, path, { ...look, ...(drawing.type === 'shape' && body !== undefined && { body }) });
  if (drawing.type !== 'shape' || !drawing.text) return;
  const delta: Delta = [{ retain: textLength(drawing.text), ...(font && { props: font }), ...(paragraph && { paragraph }) }];
  if (font || paragraph) draft.add({ path: [...path, 'text'], delta });
  if (font === null) { const plain = withoutOwn(drawing.text); if (plain.length) draft.add({ path: [...path, 'text'], delta: plain }); }
}

// What is said for all of a series, single points no longer say otherwise.
export function dropFromPoints(draft: Draft<unknown>, points: Path, change: PartLook): void {
  for (const point of Object.keys(draft.get<object>(points) ?? {})) {
    for (const [key, value] of Object.entries(change)) {
      const path = [...points, point, key], own = draft.get<object>(path);
      if (own === undefined || value === undefined) continue;
      if (key === 'fill' || value === null) draft.set(path, undefined);
      else { draft.patch(path, Object.fromEntries(Object.keys(value as object).map((name) => [name, undefined]))); if (isEmpty(draft.get<object>(path) ?? {})) draft.set(path, undefined); }
    }
    if (isEmpty(draft.get<object>([...points, point]) ?? {})) draft.set([...points, point], undefined);
  }
  if (isEmpty(draft.get<object>(points) ?? { some: true })) draft.set(points, undefined);
}

const takesMarker = (chart: Chart, series: number): boolean => { const plot = plotOf(chart, chart.series[series]); return plot !== undefined && isLined(plot); };

// The label of a point shows what those of its series show, until it is told to show something else.
const NONE_SHOWN = { showValue: false, showCategory: false, showSeries: false, showPercent: false, showSize: false, showLegendKey: false } satisfies DataLabels;
const SHOWN = ['showValue', 'showCategory', 'showSeries', 'showPercent', 'showSize', 'showLegendKey', 'showRange', 'separator', 'position', 'format', 'formatLinked'] as const;
export function ownLabel(draft: Draft<unknown>, at: Path, chart: Chart, series: number, point: number): void {
  const own = chart.series[series], all = own?.labels ?? plotOf(chart, own)?.labels;
  if (!own || own.labels?.points?.[point]) return;
  // Without labels, this is the only one: what is not said to be hidden, Office would show.
  if (!own.labels) draft.set([...at, 'series', series, 'labels'], all ?? { ...NONE_SHOWN, ...(!chart.plots.some(isNewer) && { font: { ...SMALL, color: gray(0.75) } }) });
  draft.set([...at, 'series', series, 'labels', 'points', point], Object.fromEntries(SHOWN.flatMap((key) => (all?.[key] === undefined ? [] : [[key, all[key]]]))));
  if (!all) draft.set([...at, 'series', series, 'labels', 'points', point, 'showValue'], true);
}

// One color for a series or point: of its bars, or of its line and markers. All that is lighter or darker in it goes along.
export function setColor(document: unknown, selection: ChartSelection, color: Color): Edit<ChartSelection> {
  const { element } = selection;
  if (element?.element !== 'series') return formatPart(document, selection, { fill: { type: 'solid', color } });
  return onChart(document, selection, (draft, at, chart) => {
    const series = chart.series[element.series], plot = plotOf(chart, series);
    if (!series || !plot) return;
    const { point } = element, painted = point === undefined || !isTree(plot) ? [point] : inBranch(series, point); // a branch with all that is in it
    for (const one of painted) paintSeries(draft, [...at, ...pathOf(chart, { ...element, point: one } as ChartPart)!], series, plot, color, one);
    if (point === undefined) dropFromPoints(draft, [...at, 'series', element.series, 'points'], isLined(plot) ? { fill: null, line: { fill: null }, marker: { fill: null, line: null } } : { fill: null });
  });
}

export function paintSeries(draft: Draft<unknown>, path: Path, series: Series, plot: Plot, color: Color, point?: number): void {
  const single = point === undefined ? series : series.points?.[point] ?? {}, old = colorOf(single) ?? colorOf(series);
  const { fill, line, marker, effects } = point === undefined ? series : { ...series, ...single }, look = { fill, line, marker, effects };
  const drawn = isLined(plot), hasLine = line?.fill?.type !== 'none', lined = drawn && hasLine && !(line?.fill && old);
  const again = old && recolored(look, old, color), isMixed = fill?.type === 'gradient' && again?.fill?.type === 'gradient' && fill.stops.some(({ color: before }, i) => again.fill?.type === 'gradient' && again.fill.stops[i]!.color === before);
  const plain = { ...look, ...again, fill: { type: 'solid', color } as const }, next = !again ? (drawn ? look : plain) : isMixed ? plain : again;
  for (const [key, value] of Object.entries(next)) if (point === undefined || value !== undefined) draft.turn([...path, key], value);
  if (lined) draft.patch([...path, 'line'], line?.width === undefined ? lineOf(color) : { fill: { type: 'solid', color } });
  if (drawn && !old && marker?.symbol !== 'none') draft.patch([...path, 'marker'], { fill: { type: 'solid', color }, line: { width: 0.75, fill: { type: 'solid', color } } });
}

// The color that a new series would have in its place: "automatic" in charts that write their colors out.
export const automaticColor = ({ index }: Series, point?: number): Color => seriesColor(point ?? index);

// ---- taking away ----

// What the Delete key does to the part that is selected. Without one, nothing: the drawing is what goes then.
export function removePart(document: unknown, selection: ChartSelection): Edit<ChartSelection> {
  const { element: part } = selection;
  if (!part) return { ops: [], selection };
  const edit = onChart(document, selection, (draft, at, chart) => {
    const path = pathOf(chart, part);
    if (!path) return;
    const place = [...at, ...path];
    switch (part.element) {
      case 'chart': case 'plotArea': case 'floor': case 'sideWall': case 'backWall': return;
      case 'title':
        draft.set(place, undefined);
        return draft.set([...at, 'noAutoTitle'], true);
      case 'axis': return draft.set([...place, 'hidden'], true);
      case 'legendEntry': return draft.set([...place, 'hidden'], true);
      case 'label':
        draft.set([...place, 'hidden'], true);
        return draft.patch(place, { text: undefined, source: undefined, layout: undefined });
      case 'labels': return dropLabels(draft, at, chart, [part.series]);
      case 'trendlineLabel': return draft.patch(place.slice(0, -1), { showEquation: undefined, showRSquared: undefined, label: undefined });
      case 'upBars': case 'downBars': return draft.set(place.slice(0, -1), undefined);
      case 'trendline': case 'errorBars': case 'shape': {
        const list = part.element === 'shape' ? place.slice(0, -2) : place.slice(0, -1), index = (part.element === 'shape' ? place.at(-2) : place.at(-1)) as number;
        if (draft.get<readonly unknown[]>(list)!.length > 1) draft.remove(list, index);
        else draft.set(list, undefined);
        return followLegend(draft, at, chart);
      }
      case 'series':
        dropSeries(draft, at, new Set([part.series]));
        followLegend(draft, at, chart);
        return touched(draft, at);
      default: return draft.set(place, undefined);
    }
  });
  return edit.ops.length ? { ops: edit.ops, selection: { path: selection.path } } : edit;
}

// Labels that all of a plot has are written to its other series first.
export function dropLabels(draft: Draft<unknown>, at: Path, chart: Chart, which: readonly number[]): void {
  for (const index of which) {
    const { plot } = chart.series[index]!, place = chart.plots.findIndex(({ id }) => id === plot), all = chart.plots[place]?.labels;
    draft.set([...at, 'series', index, 'labels'], undefined);
    if (!all || !draft.get([...at, 'plots', place, 'labels'])) continue;
    for (const [i, other] of chart.series.entries()) if (other.plot === plot && !which.includes(i) && !other.labels) draft.set([...at, 'series', i, 'labels'], all);
    draft.set([...at, 'plots', place, 'labels'], undefined);
  }
}

// ---- places ----

const round = (value: number): number => Math.round(value * 1e5) / 1e5;
type Size = Pick<Rect, 'width' | 'height'>; // of the chart

// Moves or sizes a part: `from` is where `boundsOfElement` says it is, `to` where it shall be, `size` that of the chart.
export function placePart(document: unknown, selection: ChartSelection, from: Rect, to: Rect, size: Size): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, chart) => {
    const part = selection.element, path = part && pathOf(chart, part);
    if (!path || !(size.width > 0 && size.height > 0)) return;
    if (part.element === 'shape') return moveShape(draft, [...at, 'shapes', part.shape], from, to, size);
    const place = [...at, ...path, 'layout'], old = draft.get<ChartTitle>([...at, ...path])?.layout, x = round(to.x / size.width), y = round(to.y / size.height);
    const sides = { width: round(Math.max(to.width, 0) / size.width), height: round(Math.max(to.height, 0) / size.height) };
    switch (part.element) {
      case 'title': case 'axisTitle': case 'axisUnits': case 'trendlineLabel': return draft.turn(place, { x, y, xEdge: true, yEdge: true } satisfies ManualLayout);
      case 'legend': return draft.turn(place, { x, y, xEdge: true, yEdge: true, ...sides } satisfies ManualLayout);
      case 'plotArea': return draft.turn(place, { inner: true, x, y, xEdge: true, yEdge: true, ...sides } satisfies ManualLayout);
      case 'label': // counted from where it would be
        ownLabel(draft, at, chart, part.series, part.point);
        return draft.turn(place, { ...old, x: round((old?.x ?? 0) + (to.x - from.x) / size.width), y: round((old?.y ?? 0) + (to.y - from.y) / size.height) } satisfies ManualLayout);
      default: return;
    }
  });
}

// What is seen of a shape may be more than its frame, so it goes from its old place the way that the one goes to the other.
function moveShape(draft: Draft<unknown>, path: Path, from: Rect, to: Rect, size: Size): void {
  const { from: [left, top], to: [right, bottom] = [left, top], size: own } = draft.get<ChartShape>(path)!, across = from.width > 0 ? to.width / from.width : 1, down = from.height > 0 ? to.height / from.height : 1;
  const x = (value: number): number => round((to.x + (value * size.width - from.x) * across) / size.width), y = (value: number): number => round((to.y + (value * size.height - from.y) * down) / size.height);
  draft.turn([...path, 'from'], [x(left), y(top)]);
  if (own) draft.turn([...path, 'size'], [round(own[0] * across), round(own[1] * down)]);
  else draft.turn([...path, 'to'], [x(right), y(bottom)]);
}

// Puts a shape, a text box or a picture on the chart, in front of all others, and selects it.
export function insertShape(document: unknown, selection: ChartSelection, drawing: Drawing, place: Rect, size: Size): Edit<ChartSelection> {
  return onChart(document, selection, (draft, at, { shapes }) => {
    if (!(size.width > 0 && size.height > 0)) return undefined;
    const from = [round(place.x / size.width), round(place.y / size.height)] as const, to = [round((place.x + place.width) / size.width), round((place.y + place.height) / size.height)] as const;
    const shape: ChartShape = { from, to, drawing: copies([drawing]).drawings[0]! };
    if (shapes) draft.insert([...at, 'shapes'], shapes.length, [shape]);
    else draft.set([...at, 'shapes'], [shape]);
    return { element: 'shape', shape: shapes?.length ?? 0 };
  });
}

// Back to where it goes by itself.
export const unplacePart = (document: unknown, selection: ChartSelection): Edit<ChartSelection> => onChart(document, selection, (draft, at, chart) => {
  const path = selection.element && pathOf(chart, selection.element);
  if (path && draft.get([...at, ...path, 'layout'])) draft.set([...at, ...path, 'layout'], undefined);
});
