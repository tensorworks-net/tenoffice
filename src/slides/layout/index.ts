// Presentations to look at: slides, layouts, masters and notes pages as scenes, and what is where on them. A thumbnail is
// the same scene, painted small. The environment is `{ fonts, ...await loadPainters(presentation) }`.
export { loadPainters, needsPainters } from '../../core/drawing/paint/load.ts';
export { paintBackground, paintLayout, paintMaster, paintNotes, paintShapes, paintSheet, paintSlide, numberOf, isEmptyPlaceholder, type DrawingSource } from './paint.ts';
export { pages } from './pages.ts';
export { sizeOfSheet, type SlideEnvironment } from './environment.ts';
export { fitShape, fitText, fitting, lettersOf, measureText, type Fit, type Fitting, type TextPlace } from './text.ts';
export { boundsOf, caretAt, frameAt, layoutAt, lineEdges, lineStarts, moveLine, offsetAt, placedParagraph, selectionRects, tableEdges, type PlacedParagraph, type PlacedPosition, type SlideCaret } from './positions.ts';
export { inCharts, shownPart } from './in-charts.ts';
export { hitTest, type Hit, type HitOptions } from './hit.ts';
