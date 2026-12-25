// What the parts of a chart are called, and which come first.
import type { PlotType } from '../model.ts';

// In which plots are drawn and listed in the legend: what covers most is behind.
export const PLOT_ORDER: Readonly<Partial<Record<PlotType, number>>> = { area: 0, surface: 0, bar: 1, histogram: 1, waterfall: 1, line: 2, stock: 2, paretoLine: 2, scatter: 3, bubble: 3 };
export const placeInOrder = (type: PlotType): number => PLOT_ORDER[type] ?? 1;

// What the things in a chart's scene were drawn for: the `source` of its items, which hit testing gives back.
export type ChartElement =
  | { readonly element: 'chart' | 'plotArea' | 'title' | 'legend' | 'dataTable' | 'floor' | 'sideWall' | 'backWall' }
  | { readonly element: 'legendEntry'; readonly entry: number }             // its place in the legend, as `Legend.entries` counts
  | { readonly element: 'axis' | 'axisTitle' | 'axisUnits' | 'majorGridlines' | 'minorGridlines'; readonly axis: string }
  | { readonly element: 'series'; readonly series: number; readonly point?: number } // the series' place in the chart
  | { readonly element: 'label'; readonly series: number; readonly point: number }
  | { readonly element: 'trendline' | 'trendlineLabel' | 'errorBars'; readonly series: number; readonly index: number }
  | { readonly element: 'dropLines' | 'highLowLines' | 'upBars' | 'downBars' | 'seriesLines'; readonly plot: string }
  | { readonly element: 'shape'; readonly shape: number };
