// What painting a chart needs from the document and the application around it.
import { OFFICE_THEME } from '../../drawing/office-theme.ts';
import type { Theme } from '../../drawing/theme.ts';
import type { DrawingEnvironment } from '../../drawing/paint/environment.ts';
import type { Chart } from '../model.ts';

export interface ChartEnvironment extends DrawingEnvironment {
  // Shows numbers the way cells do. Absent: a few simple formats are understood (number.ts).
  readonly formatNumber?: (value: number, format: string, date1904?: boolean) => string;
  readonly transparentCharts?: boolean;    // a chart that says nothing of its background has none: slides and Word documents. In sheets it is white
}

export type Environment = ChartEnvironment & { readonly theme: Theme }; // Office's own where the document has none

// The document's theme and colors, with those that the chart has instead.
export function environmentOf(chart: Chart, environment: ChartEnvironment): Environment {
  const colors = { ...environment.colors, ...(chart.theme?.colors && { theme: chart.theme.colors }), ...(chart.colorMap && { map: chart.colorMap }) };
  return { ...environment, theme: { ...OFFICE_THEME, ...environment.theme, ...chart.theme }, colors };
}
