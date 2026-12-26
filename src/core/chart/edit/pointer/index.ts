// The parts of a chart under the pointer and the arrow keys: a mode of `DrawingPointer`, for when a chart is all that is selected. To
// be loaded when somebody selects one.
//
//   const parts = new PartEditing(() => environment);  // that charts are painted in; the same object as long as nothing is new
//   pointer.edit(parts);                              // until something else is selected
//   const { ops, selection: next } = setSeries(document, parts.within(document, selection)!, { … }); // a button, on the part that was clicked
//   parts.select(applyAll(document, ops), next);
//
// As in Office a click on a point takes all of its series, and the next one the point alone, so with the entries of a legend. The
// title, the legend, the plot area, labels and shapes go where they are dragged. The background is the chart itself, which moves.
import { applyAll, get, type Edit } from '../../../document/op.ts';
import { HANDLES } from '../../../drawing/edit/arrange.ts';
import type { Arrow } from '../../../drawing/edit/keys.ts';
import { drawingAt, type DrawingSelection, type Placed } from '../../../drawing/edit/places.ts';
import { sidesOf, type Grip, type Mode } from '../../../drawing/edit/pointer/grips.ts';
import type { Point } from '../../../drawing/edit/transform.ts';
import { frameMatrix } from '../../../drawing/geometry/transform.ts';
import type { ChartFrame, Drawing, Frame } from '../../../drawing/model.ts';
import { withEditedCharts } from '../../../drawing/object-charts.ts';
import { equal } from '../../../equal.ts';
import { invertMatrix, transformPoint, type Rect } from '../../../paint/scene.ts';
import type { Press } from '../../../text/edit/input/index.ts';
import type { TextSelection } from '../../../text/edit/selection.ts';
import type { Chart } from '../../model.ts';
import type { ChartElement } from '../../paint/elements.ts';
import type { ChartEnvironment } from '../../paint/environment.ts';
import { boundsOfElement, elementsIn, hitTest } from '../../paint/hit.ts';
import { layoutChart, type ChartLayout } from '../../paint/paint.ts';
import { textIn } from '../../paint/texts.ts';
import type { ChartPart, ChartSelection } from '../context.ts';
import { pathOf } from '../elements.ts';
import { placePart, removePart } from '../format.ts';
import { nextPart, ownerOf, stepPart } from '../keys.ts';
import { isWritten, openPart } from '../text.ts';

const SIZED: ReadonlySet<ChartPart['element']> = new Set(['legend', 'plotArea', 'shape'] as const);
const SHOWN: ReadonlySet<ChartPart['element']> = new Set(['legend', 'dataTable', 'axisTitle', 'majorGridlines', 'minorGridlines'] as const); // if the chart has them
const FINE = 1;                            // points, with Ctrl

// The chart that a drawing shows. The picture of an object that nobody has edited has no parts.
const chartOf = (drawing: Drawing | undefined): ChartFrame | undefined => {
  const shown = drawing && withEditedCharts(drawing);
  return shown?.type === 'chart' ? shown : undefined;
};
const local = (frame: Frame, at: Point): Point => transformPoint(invertMatrix(frameMatrix(frame)), ...at);
const isArrow = (to: string): to is Arrow => to === 'left' || to === 'right' || to === 'up' || to === 'down';

export class PartEditing implements Mode {
  readonly #environment: () => ChartEnvironment;
  readonly #shown: (chart: Chart) => Chart;
  // With the id of the drawing that it is in, and the number of the series, whose place may be another one by now.
  #part: { readonly of: string; readonly element: ChartPart; readonly series?: number | undefined } | undefined;
  #last: { readonly of: readonly unknown[]; readonly layout: ChartLayout } | undefined;

  // `shown`: the chart as it is painted, if that is with what stands in cells now.
  constructor(environment: () => ChartEnvironment, shown = (chart: Chart): Chart => chart) {
    this.#environment = environment;
    this.#shown = shown;
  }

  #layout(frame: ChartFrame, { width, height }: Pick<Frame, 'width' | 'height'>): ChartLayout {
    const chart = this.#shown(frame.chart), environment = this.#environment(), of = [chart, width, height, environment];
    if (!this.#last || of.some((one, i) => one !== this.#last!.of[i])) this.#last = { of, layout: layoutChart(chart, width, height, environment) };
    return this.#last.layout;
  }

  #keep(drawing: Drawing, element: ChartPart | undefined): void {
    this.#part = element && element.element !== 'chart' ? { of: drawing.id, element, ...('series' in element && { series: chartOf(drawing)?.chart.series[element.series]?.index }) } : undefined;
  }
  // The selected part, if it is still there.
  #partOf(drawing: Drawing): ChartPart | undefined {
    const chart = chartOf(drawing)?.chart, part = this.#part;
    if (!chart || part?.of !== drawing.id) return undefined;
    const element = 'series' in part.element ? { ...part.element, series: chart.series.findIndex(({ index }) => index === part.series) } : part.element;
    const path = pathOf(chart, element);
    return path && !(SHOWN.has(element.element) && get(chart, path) === undefined) ? element : undefined;
  }

  // For the commands of chart/edit: the selected chart with the part that is selected in it. Undefined: no chart, or several drawings.
  within(document: unknown, { drawings: [only, ...more] }: DrawingSelection): ChartSelection | undefined {
    const drawing = only && !more.length ? drawingAt(document, only.path) : undefined;
    if (!only || !drawing || (drawing.type !== 'chart' && !(drawing.type === 'object' && drawing.chart))) return undefined;
    const element = this.#partOf(drawing);
    return { path: only.path, ...(element && { element }) };
  }

  // Selects another part, or what a command gives, of the document after it. Without an `element` all of the chart.
  select(document: unknown, { path, element }: ChartSelection): void {
    const drawing = drawingAt(document, path);
    if (drawing) this.#keep(drawing, element);
  }

  // ---- the pointer ----

  readonly outline: Mode['outline'] = ({ drawing, frame }) => {
    const part = this.#partOf(drawing), shown = chartOf(drawing);
    return part && shown && boundsOf(this.#layout(shown, frame), part);
  };

  readonly grips: Mode['grips'] = (placed, options) => {
    const part = this.#partOf(placed.drawing), box = part && this.outline?.(placed, options);
    if (!box) return undefined;
    const matrix = frameMatrix(placed.frame);
    return SIZED.has(part.element) ? sidesOf(box, options).map(({ handle, at }) => ({ grip: { does: 'part', part, handle }, at: transformPoint(matrix, ...at) })) : [];
  };

  readonly gripAt: Mode['gripAt'] = ({ drawing, frame }, at, { tolerance }) => {
    const shown = chartOf(drawing), found = shown && hitTest(this.#layout(shown, frame), ...local(frame, at), tolerance);
    if (!found || found.element === 'chart') return undefined;
    const now = this.#partOf(drawing), owner = ownerOf(found), isWithin = now && equal(ownerOf(now), owner);
    // The titles of an axis, trendlines and all else that is not one of many are taken at once.
    const part = isWithin || !(found.element === 'series' || found.element === 'legendEntry') ? found : owner;
    return { does: 'part', part };
  };

  // Whether that is the selected part, and a text to write in: a title or a label.
  isOnText({ drawing }: Placed, grip: Grip | undefined): boolean {
    const part = this.#partOf(drawing);
    return isWritten(part) && grip?.does === 'part' && !grip.handle && equal(grip.part, part);
  }

  // Into the text of the selected part, all of which is selected then. From there on it is a text like any other, at a path with
  // 'chart' in it: `chartText` of the environment says where its letters are. Undefined: the part has none.
  open(document: unknown, selection: DrawingSelection, frame: Pick<Frame, 'width' | 'height'>): Edit<TextSelection> | undefined {
    const at = this.within(document, selection), shown = at?.element && isWritten(at.element) ? chartOf(drawingAt(document, at.path)) : undefined;
    return shown && openPart(document, at!, textIn(this.#layout(shown, frame).scene, at!.element as ChartElement));
  }

  readonly taken: Mode['taken'] = (grip, { drawing }) => { this.#keep(drawing, grip?.does === 'part' ? grip.part : undefined); };

  readonly drag: Mode['drag'] = (document, selection, { path, drawing, frame }, grip, from, to) => {
    const shown = chartOf(drawing);
    if (!shown || grip.does !== 'part') return { ops: [], selection };
    const element = grip.part.element === 'legendEntry' ? ownerOf(grip.part) : grip.part, layout = this.#layout(shown, frame), box = boundsOf(layout, element);
    if (element !== grip.part) this.#keep(drawing, element); // who pulls at an entry pulls the legend, and has it afterwards
    const [x, y] = local(frame, from), [toX, toY] = local(frame, to);
    return { ops: box ? placePart(document, { path, element }, box, pulled(box, grip, [toX - x, toY - y]), layout).ops : [], selection };
  };

  // ---- the keys ----

  // Enter goes into the chart, the arrows from part to part, with Ctrl they move the part, with Shift they size it; Delete takes it away, and
  // Escape leads out again. Undefined: it is not about a part. `frame` is the size that the chart has.
  press(document: unknown, selection: DrawingSelection, press: Press, frame: Pick<Frame, 'width' | 'height'>): Edit<DrawingSelection> | undefined {
    const at = this.within(document, selection), shown = at && chartOf(drawingAt(document, at.path));
    if (!at || !shown) return undefined;
    const layout = this.#layout(shown, frame), { element } = at;
    const to = (next: ChartPart | undefined): Edit<DrawingSelection> => {
      this.select(document, { path: at.path, ...(next && { element: next }) });
      return { ops: [], selection: { ...selection } };
    };
    if (press.does === 'edit' || press.does === 'enter') return element ? undefined : to(elementsIn(layout).find((part) => part.element !== 'chart'));
    if (!element) return undefined;
    if (press.does === 'escape') return to(undefined);
    if (press.does === 'delete') {
      const edit = removePart(document, at);
      this.select(applyAll(document, edit.ops), edit.selection);
      return { ops: edit.ops, selection: { ...selection } };
    }
    if (press.does !== 'move' || !isArrow(press.to)) return undefined;
    if (press.reach || press.extend) return { ops: stepPart(document, at, layout, press.to, { grow: press.extend, ...(press.reach && { step: FINE }) }).ops, selection: { ...selection } };
    return to(nextPart(elementsIn(layout).filter((part) => part.element !== 'chart'), element, press.to));
  }
}

const boundsOf = (layout: ChartLayout, part: ChartPart): Rect | undefined => (part.element === 'labels' ? undefined : boundsOfElement(layout, part));

// By a handle its side goes along, or else all of it.
function pulled({ x, y, width, height }: Rect, { handle }: Extract<Grip, { readonly does: 'part' }>, [dx, dy]: Point): Rect {
  if (!handle) return { x: x + dx, y: y + dy, width, height };
  const [across, down] = HANDLES[handle], wide = Math.max(1, width + across * dx), high = Math.max(1, height + down * dy);
  return { x: across < 0 ? x + width - wide : x, y: down < 0 ? y + height - high : y, width: wide, height: high };
}
