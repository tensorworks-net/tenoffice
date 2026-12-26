// What painting a chart needs from the document and the application around it.
import type { TextRules } from './text.ts';
import { OFFICE_THEME } from '../../drawing/office-theme.ts';
import type { Theme } from '../../drawing/theme.ts';
import type { DrawingEnvironment } from '../../drawing/paint/environment.ts';
import type { Chart } from '../model.ts';

export interface ChartEnvironment extends DrawingEnvironment {
  // Shows numbers the way cells do. Absent: a few simple formats are understood (number.ts).
  readonly formatNumber?: (value: number, format: string, date1904?: boolean) => string;
  readonly libreOffice?: typeof import('./libreoffice/index.ts'); // for charts of OpenDocument. Absent: they are laid out like all others
  readonly maps?: typeof import('./regions.ts'); // what draws maps, which few charts are. Absent: nothing is where one is
  readonly transparentCharts?: boolean;    // a chart that says nothing of its background has none: slides and Word documents. In sheets it is white
}

export type Environment = ChartEnvironment & { readonly theme: Theme; readonly text?: TextRules }; // Office's own theme where the document has none

// The document's theme and colors, with those that the chart has instead.
export function environmentOf(chart: Chart, environment: ChartEnvironment): Environment {
  const colors = { ...environment.colors, ...(chart.theme?.colors && { theme: chart.theme.colors }), ...(chart.colorMap && { map: chart.colorMap }) };
  return { ...environment, theme: { ...OFFICE_THEME, ...environment.theme, ...chart.theme }, colors };
}
