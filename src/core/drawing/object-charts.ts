// The chart that an embedded object of Microsoft Graph or Excel shows, and whether it still is what the object says. Nobody
// makes such an object anew: once its chart is edited, it is a chart like any other, with a workbook of its own.
import type { Chart } from '../chart/model.ts';
import { digestOf } from './diagram-shapes.ts';
import type { ChartFrame, Drawing, Group, ObjectFrame } from './model.ts';

// For who reads an object, when all is known of its chart.
export const shownBy = (chart: Chart): Pick<ObjectFrame, 'chart' | 'chartMark'> => ({ chart, chartMark: digestOf(chart) });

const made = new WeakMap<ObjectFrame, ChartFrame>(); // the same one each time, for those who keep what they worked out for a chart

// Writers ask again for each nested group. Visit a subtree just once, and only copy a list of
// children if a drawing in it changed. Office also substitutes shapes for OpenDocument controls.
const office = new WeakMap<Group, Group>(), edited = new WeakMap<Group, Group>();
function groupOf(group: Group, known: WeakMap<Group, Group>, change: (drawing: Drawing) => Drawing): Group {
  const found = known.get(group);
  if (found) return found;
  let children: Drawing[] | undefined;
  for (let i = 0; i < group.children.length; i++) {
    const child = group.children[i]!, drawing = change(child);
    if (drawing !== child) (children ??= group.children.slice())[i] = drawing;
  }
  const result = children ? { ...group, children } : group;
  known.set(group, result);
  if (children) known.set(result, result);
  return result;
}

// What the formats of Microsoft Office have for a drawing: for those that only OpenDocument knows, such as its form controls,
// the shape that they look like.
export function forOffice(given: Drawing): Drawing {
  if (given.type === 'group') return groupOf(given, office, forOffice);
  const drawing = withEditedCharts(given);
  if (drawing.type !== 'object' || !drawing.instead || !/^<(draw|dr3d):/.test(drawing.extra ?? '')) return drawing;
  const { type: _, extra: __, instead, ...common } = drawing;
  return { ...instead, ...common, type: 'shape' };
}

// To be asked before a drawing is written or painted. One in which no such chart was edited is given back itself.
export function withEditedCharts(drawing: Drawing): Drawing {
  if (drawing.type === 'group') return groupOf(drawing, edited, withEditedCharts);
  if (drawing.type !== 'object' || !drawing.chart || drawing.chartMark === undefined || digestOf(drawing.chart) === drawing.chartMark) return drawing;
  const before = made.get(drawing);
  if (before) return before;
  const { id, name, title, description, decorative, hidden, link, hoverLink, frame, placeholder, locks, chart } = drawing;
  const kept = Object.fromEntries(Object.entries({ name, title, description, decorative, hidden, link, hoverLink, frame, placeholder, locks }).filter(([, value]) => value !== undefined));
  const instead: ChartFrame = { ...kept, type: 'chart', id, chart: { ...chart, workbook: { edited: true } } };
  made.set(drawing, instead);
  return instead;
}
