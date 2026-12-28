// Showing sheets: on the screen, for a pointer, and on paper.

// ---- measures ----

export { loadPainters, needsPainters, type Painters } from '../../core/drawing/paint/load.ts';
export { prepare } from './prepare.ts';
export { loadConditions } from './conditions/load.ts';
export type { CellSource, SheetEnvironment } from './environment.ts';
export { cellRect, columnAt, geometryOf, leftOf, rangeRect, type SheetGeometry } from './geometry.ts';
export type { Axis } from './axis.ts';
export { fittingHeight, fittingWidth, measureRows } from './heights.ts';
export { columnPixels, columnWidth, digitOf, PIXEL, paperOf, pointsToWidth, widthToPoints, type Digit, type Paper } from './sizes.ts';

// ---- painting ----

// All of a window, as a `Page`; and what it is made of, for those who want to put it together themselves.
export { paintAhead, paintWindow, type WindowPaintOptions } from './window.ts';
export { paintCells, type PaintOptions } from './cells.ts';
export { SheetTiles, type Tile } from './tiles.ts';
export { headingSizes, outlineSize, paintColumnHeadings, paintLevelButtons, paintOutline, paintRowHeadings, type HeadingState } from './headings.ts';
export { frameOfDrawing } from './anchors.ts';
export { drawingEnvironment, drawingsIn, drawingsRect, paintDrawings, type PlacedDrawing } from './drawings.ts';
export { chartSheetHit, chartWindowOf, isChartSheet, paintChartSheet, type ChartSheetWindow } from './chart-sheet.ts';
export { noteRect, paintNote, paintNotes } from './notes.ts';
export { paintActive, paintBackground } from './overlay.ts';
export { presetStyle, presetStyleNames } from './styles/presets.ts';
export { pages } from './print/pages.ts';

// ---- the window: panes, what is under the pointer, where the keys lead ----

export {
  cellAtPoint, paneAt, scrollBy, scrollTo, toSheet, toWindow, visibleParts, windowOf,
  type Pane, type PaneName, type Scroll, type SheetWindow, type VisiblePart, type WindowSize,
} from './panes.ts';
export { extentOf, scrollAt, scrolledTo, ScrollTrack, type SheetExtent } from './scrolling.ts';
export { fillHandleRect, sheetHit, type HitOptions, type SheetHit, type SheetLink } from './hit.ts';
export { currentRegion, dataEdge, lastCell, neighbor, nextInSelection, withMerges } from './navigate.ts';
export { sizeText, tooltipOf, widthOfPoints } from './tooltips.ts';
export { buttonAt, commentAt, hasList, linksIn, validationAt } from './extras.ts';
export { mistakeAt, MISTAKES } from './mistakes.ts';
export { mergeAt } from './merges.ts';
export { viewOf, type AreaView, type CellView } from './view.ts';
