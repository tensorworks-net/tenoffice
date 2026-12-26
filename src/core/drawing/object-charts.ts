// The chart that an embedded object of Microsoft Graph or Excel shows, and whether it still is what the object says. Nobody
// makes such an object anew: once its chart is edited, it is a chart like any other, with a workbook of its own.
import type { Chart } from '../chart/model.ts';
import { digestOf } from './diagram-shapes.ts';
import type { ChartFrame, Drawing, ObjectFrame } from './model.ts';

// For who reads an object, when all is known of its chart.
export const shownBy = (chart: Chart): Pick<ObjectFrame, 'chart' | 'chartMark'> => ({ chart, chartMark: digestOf(chart) });

const made = new WeakMap<ObjectFrame, ChartFrame>(); // the same one each time, for those who keep what they worked out for a chart

// To be asked before a drawing is written or painted. One in which no such chart was edited is given back itself.
export function withEditedCharts(drawing: Drawing): Drawing {
  if (drawing.type === 'group') {
    const children = drawing.children.map(withEditedCharts);
    return children.some((child, i) => child !== drawing.children[i]) ? { ...drawing, children } : drawing;
  }
  if (drawing.type !== 'object' || !drawing.chart || drawing.chartMark === undefined || digestOf(drawing.chart) === drawing.chartMark) return drawing;
  const before = made.get(drawing);
  if (before) return before;
  const { id, name, title, description, decorative, hidden, link, hoverLink, frame, placeholder, locks, chart } = drawing;
  const kept = Object.fromEntries(Object.entries({ name, title, description, decorative, hidden, link, hoverLink, frame, placeholder, locks }).filter(([, value]) => value !== undefined));
  const instead: ChartFrame = { ...kept, type: 'chart', id, chart: { ...chart, workbook: { edited: true } } };
  made.set(drawing, instead);
  return instead;
}
