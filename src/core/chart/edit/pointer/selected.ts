// The chart that is all that is selected, or in which somebody writes, for the pointer of an application: its parts can be chosen as
// long as that is so, unless something else is edited. What that takes, `PartEditing`, is loaded when the first chart is selected.
import { applyAll, type Edit } from '../../../document/op.ts';
import { drawingAt, type DrawingSelection, type Placed } from '../../../drawing/edit/places.ts';
import type { Grip } from '../../../drawing/edit/pointer/grips.ts';
import type { DrawingPointer } from '../../../drawing/edit/pointer/index.ts';
import type { Point } from '../../../drawing/edit/transform.ts';
import type { Press } from '../../../text/edit/input/index.ts';
import type { TextSelection } from '../../../text/edit/selection.ts';
import type { Chart } from '../../model.ts';
import type { ChartEnvironment } from '../../paint/environment.ts';
import type { ChartSelection } from '../context.ts';
import type { PartEditing } from './index.ts';

// For a button, on the chart and the part of it that was clicked.
export type ChartCommand<D> = (document: D, chart: ChartSelection) => Edit<ChartSelection> | undefined;

export interface SelectedChartOptions<D> {
  readonly pointer: Pick<DrawingPointer<unknown>, 'mode' | 'edit' | 'cancel'>;
  readonly environment: () => ChartEnvironment; // that charts are painted in; the same object as long as nothing is new
  readonly shown?: (chart: Chart) => Chart;     // as it is painted, if that is with what stands in cells now
  readonly placed: (document: D, selection: DrawingSelection) => Placed | undefined; // the drawing that is selected, with the frame that it is seen in
  readonly gripAt: (document: D, selection: DrawingSelection, at: Point) => Grip | undefined; // that of the pointer
}

export class SelectedChart<D> {
  readonly #options: SelectedChartOptions<D>;
  #loaded: typeof PartEditing | undefined;
  #loading: Promise<void> | undefined;
  #parts: PartEditing | undefined;

  constructor(options: SelectedChartOptions<D>) { this.#options = options; }

  // Without a network the next time tries again.
  load(): Promise<void> {
    return (this.#loading ??= import('./index.ts').then((all) => { this.#loaded = all.PartEditing; }).catch(() => { this.#loading = undefined; }));
  }

  // To be asked before anything is done with the pointer or painted, for it keeps the mode of the pointer in step with what is selected.
  // Undefined: no chart is, something else is edited, or this is not loaded yet.
  parts(document: D, selection: DrawingSelection): PartEditing | undefined {
    const { pointer, environment, shown } = this.#options;
    if (!chartIn(document, selection)) {
      if (this.#parts && pointer.mode === this.#parts) pointer.edit(undefined);
      this.#parts = undefined;
    } else if (!this.#loaded) void this.load();
    else if (!pointer.mode) pointer.edit(this.#parts = new this.#loaded(environment, shown));
    return pointer.mode === this.#parts ? this.#parts : undefined;
  }

  // With the part of it that is selected, for the commands of chart/edit.
  chart(document: D, selection: DrawingSelection): ChartSelection | undefined {
    return this.parts(document, selection)?.within(document, selection) ?? chartIn(document, selection);
  }

  run(document: D, selection: DrawingSelection, command: ChartCommand<D>): Edit<ChartSelection> | undefined {
    const chart = this.chart(document, selection), edit = chart && command(document, chart);
    if (edit) this.#parts?.select(applyAll(document, edit.ops), edit.selection);
    return edit;
  }

  // Undefined: it is not about a part.
  press(document: D, selection: DrawingSelection, press: Press): Edit<DrawingSelection> | undefined {
    const [parts, placed] = this.#placed(document, selection);
    return placed && parts!.press(document, selection, press, placed.frame);
  }

  // Into the text of the part that is selected, all of which is selected then. Undefined: it has none.
  open(document: D, selection: DrawingSelection): Edit<TextSelection> | undefined {
    const [parts, placed] = this.#placed(document, selection);
    return placed && parts!.open(document, selection, placed.frame);
  }

  // Whether the selected part is what is at a point, and has a text to write in.
  isOnText(document: D, selection: DrawingSelection, at: Point): boolean {
    const [parts, placed] = this.#placed(document, selection);
    return placed !== undefined && parts!.isOnText(placed, this.#options.gripAt(document, selection, at));
  }

  // What Escape does first: calls off what is dragged, drawn or edited. The parts are nothing to be called off.
  cancel(): boolean {
    const { pointer } = this.#options, { mode } = pointer, isParts = mode !== undefined && mode === this.#parts;
    if (isParts) pointer.edit(undefined);
    const isCalledOff = pointer.cancel();
    if (isParts) pointer.edit(mode);
    return isCalledOff;
  }

  #placed(document: D, selection: DrawingSelection): readonly [PartEditing?, Placed?] {
    const parts = this.parts(document, selection);
    return parts ? [parts, this.#options.placed(document, selection)] : [];
  }
}

function chartIn(document: unknown, { drawings: [only, ...more] }: DrawingSelection): ChartSelection | undefined {
  const drawing = only && !more.length ? drawingAt(document, only.path) : undefined;
  return drawing?.type === 'chart' || (drawing?.type === 'object' && drawing.chart) ? { path: only!.path } : undefined;
}
