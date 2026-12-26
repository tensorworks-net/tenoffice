// Writing in a chart itself: titles and labels are texts like any other once they say something of their own.
import { get, type Edit } from '../../document/op.ts';
import { Draft } from '../../drawing/edit/draft.ts';
import { select, type TextSelection } from '../../text/edit/selection.ts';
import { plainText, richText, textLength, type RichText } from '../../text/text.ts';
import type { PartText } from '../paint/texts.ts';
import { chartIn, type ChartPart, type ChartSelection } from './context.ts';
import { pathOf } from './elements.ts';
import { setLabelText } from './parts.ts';

const WRITTEN: ReadonlySet<ChartPart['element']> = new Set(['title', 'axisTitle', 'axisUnits', 'label', 'trendlineLabel'] as const);
export const isWritten = (element: ChartPart | undefined): boolean => element !== undefined && WRITTEN.has(element.element);

// Opens the selected part for `typeText` and all other commands on text, with all of it selected. What it showed by itself
// becomes its text: `shown` is `textIn(scene, element)` of chart/paint. Undefined: there is nothing to write in.
export function openPart(document: unknown, at: ChartSelection, shown: PartText | undefined): Edit<TextSelection> | undefined {
  const chart = chartIn(document, at), { element } = at, path = chart && element && isWritten(element) ? pathOf(chart, element) : undefined;
  if (!path || !shown) return undefined;
  const full = [...at.path, 'chart', ...path, 'text'], own = get(document, full) as RichText | undefined;
  if (own) return { ops: [], selection: select(full, 0, textLength(own) - 1) };
  const said = typeof shown.said === 'string' ? shown.said : plainText(shown.said), isLabel = element!.element === 'label' || element!.element === 'trendlineLabel';
  const selection = select(full, 0, said.length), place = full.slice(0, -1), draft = new Draft(document);
  if (isLabel) return { ops: setLabelText(document, at, said).ops, selection };
  if (!draft.get(place)) draft.set(place, {});
  draft.patch(place, { text: richText(said), source: undefined });
  return { ops: draft.ops, selection };
}
