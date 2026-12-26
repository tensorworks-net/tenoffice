// What commands have to be told of the titles and labels of charts, which say little themselves of how they look.
import type { PartText } from '../../core/chart/paint/texts.ts';
import { get, type Path } from '../../core/document/op.ts';
import type { ChartFrame } from '../../core/drawing/model.ts';
import type { TextContext } from '../../core/text/edit/context.ts';
import { rangeOf } from '../../core/text/edit/selection.ts';
import type { Presentation } from '../model.ts';
import { sheetAt } from '../resolve/index.ts';
import type { SlideEnvironment } from './environment.ts';
import { frameAt } from './positions.ts';
import { environmentOf } from './text.ts';

// For the commands on formatting, in place of `TEXT`, while somebody writes in a chart.
export function inCharts(environment: SlideEnvironment): TextContext<Presentation> {
  const shown = (document: Presentation, path: Path): PartText | undefined => {
    const at = path.lastIndexOf('chart'), own = path.slice(0, at), sheet = sheetAt(document, path), frame = sheet && frameAt(sheet, own), drawing = get(document, own) as ChartFrame | undefined;
    if (!frame || !drawing?.chart) return undefined;
    const paints = environmentOf(drawing, sheet, environment), scene = paints.chart?.(drawing.chart, frame.width, frame.height, paints);
    return scene && paints.chartText?.(drawing.chart, path.slice(at + 1), scene);
  };
  return {
    ranges: (document, selection) => [rangeOf(document, selection)],
    paragraph: (_, __, { props }) => ({ align: 'center', ...props }),
    character: (document, path, _, own) => ({ ...shown(document, path)?.font, ...own }),
  };
}
