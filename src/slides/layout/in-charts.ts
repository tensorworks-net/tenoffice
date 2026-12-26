// What commands have to be told of the titles and labels of charts, which say little themselves of how they look.
import { partOfText } from '../../core/chart/edit/elements.ts';
import type { ChartElement } from '../../core/chart/paint/elements.ts';
import type { PartText } from '../../core/chart/paint/texts.ts';
import { get, type Path } from '../../core/document/op.ts';
import type { ChartFrame } from '../../core/drawing/model.ts';
import type { TextContext } from '../../core/text/edit/context.ts';
import { rangeOf } from '../../core/text/edit/selection.ts';
import type { Presentation } from '../model.ts';
import { sheetAt } from '../resolve/index.ts';
import { partText } from './chart-text.ts';
import type { SlideEnvironment } from './environment.ts';
import { frameAt } from './positions.ts';
import { environmentOf } from './text.ts';

// What a part of the chart at `path` says as it is painted, for `openPart` of chart/edit.
export function shownPart(document: Presentation, path: Path, element: ChartElement, environment: SlideEnvironment): PartText | undefined {
  const sheet = sheetAt(document, path), drawing = get(document, path) as ChartFrame | undefined, frame = sheet && frameAt(sheet, path);
  return drawing && frame && partText(drawing, element, frame, environmentOf(drawing, sheet, environment));
}

// For the commands on formatting, in place of `TEXT`, while somebody writes in a chart.
export function inCharts(environment: SlideEnvironment): TextContext<Presentation> {
  const shown = (document: Presentation, path: Path): PartText | undefined => {
    const at = path.lastIndexOf('chart'), drawing = path.slice(0, at), frame = get(document, drawing) as ChartFrame | undefined, element = frame?.chart && partOfText(frame.chart, path.slice(at + 1));
    return element && shownPart(document, drawing, element, environment);
  };
  return {
    ranges: (document, selection) => [rangeOf(document, selection)],
    paragraph: (_, __, { props }) => ({ align: 'center', ...props }),
    character: (document, path, _, own) => ({ ...shown(document, path)?.font, ...own }),
  };
}
