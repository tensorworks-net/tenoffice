// Editing charts, wherever they are: on slides, on sheets, in texts. Commands take a document and which chart in it is
// selected, and which part of that, and give operations and what is selected afterwards; see "Editing" in
// docs/architecture.md. `hitTest` and `boundsOfElement` of chart/paint say what is where.
export { faultsOfChart, repairChart } from './check.ts';
export { CHART_COLORS, colorOf } from './colors.ts';
export { chartIn, isFromCells, type Change, type ChartPart, type ChartSelection } from './context.ts';
export { hideCategories, insertCategories, moveCategories, newChart, removeCategories, setCells, switchRowsAndColumns } from './data.ts';
export { sourceOf, tableOf, type ChartColumn, type ChartTable } from '../table.ts';
export { mapChartSelection, partOfText, pathOf } from './elements.ts';
export { isWritten, openPart } from './text.ts';
export { formatPart, insertShape, placePart, removePart, setColor, unplacePart, type PartLook } from './format.ts';
export { nextPart, stepPart } from './keys.ts';
export { canCombine, kindOf, setKind, setSecondary, setSeriesKind } from './kind.ts';
export {
  setAxis, setChart, setCrossing, setDataTable, setElements, setErrorBars, setGridlines, setLabels, setLabelText, setLegend, setPlot, setSeries, setTitle, setTrendline, setView, showEntry,
  type AxisChange, type ChartChange, type Elements, type ErrorBarsChange, type LabelChange, type PlotChange, type SeriesChange, type TrendlineChange,
} from './parts.ts';
export { addSeries, hideSeries, moveSeries, removeSeries, setSeriesData, setSource } from './series.ts';
export { CHART_STYLES, quickLayouts, resetLooks, resetPart, setColors, setStyle, type ChartStyle } from './styles.ts';
