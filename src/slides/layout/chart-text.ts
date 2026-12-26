// The titles and labels of charts that somebody writes in, as they are laid out on the slide.
import type { Chart } from '../../core/chart/model.ts';
import { partOfText } from '../../core/chart/edit/elements.ts';
import type { ChartElement } from '../../core/chart/paint/elements.ts';
import { textIn, type PartText } from '../../core/chart/paint/texts.ts';
import { get, type Path } from '../../core/document/op.ts';
import { frameMatrix } from '../../core/drawing/geometry/transform.ts';
import type { Drawing, Frame } from '../../core/drawing/model.ts';
import { withEditedCharts } from '../../core/drawing/object-charts.ts';
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import type { TextLayout } from '../../core/drawing/paint/text.ts';
import { multiply } from '../../core/paint/scene.ts';
import type { RichText } from '../../core/text/text.ts';

const chartOf = (drawing: Drawing): Chart | undefined => { const shown = withEditedCharts(drawing); return shown.type === 'chart' ? shown.chart : undefined; };

// What a part of a chart says, and how. Undefined: nothing that somebody could write in, or charts are not loaded yet.
export function partText(drawing: Drawing, element: ChartElement, { width, height }: Pick<Frame, 'width' | 'height'>, own: DrawingEnvironment): PartText | undefined {
  const chart = chartOf(drawing), scene = chart && own.chart?.(chart, width, height, own); // the one that is painted
  return scene && textIn(scene, element);
}

export function textInChart(drawing: Drawing, path: Path, frame: Frame, own: DrawingEnvironment): TextLayout | undefined {
  const chart = chartOf(drawing), element = chart && partOfText(chart, path), found = element && partText(drawing, element, frame, own), text = get(chart, path) as RichText | undefined;
  if (!found?.block || !text) return undefined;
  const { block, matrix } = found;
  return { block, matrix: multiply(frameMatrix(frame), matrix), room: { x: 0, y: 0, width: block.width, height: block.height }, text };
}
