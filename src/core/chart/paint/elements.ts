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
