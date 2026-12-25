// Presentations to look at: slides, layouts, masters and notes pages as scenes, and what is where on them. A thumbnail is
// the same scene, painted small. Shapes that have names need `presets` in the environment: `await loadPresets()`.
export { loadPresets } from '../../core/drawing/geometry/presets.ts';
export { paintBackground, paintLayout, paintMaster, paintNotes, paintShapes, paintSheet, paintSlide, pages, numberOf, isEmptyPlaceholder, type DrawingSource } from './paint.ts';
export { sizeOfSheet, type SlideEnvironment } from './environment.ts';
export {
  boundsOf, caretAt, fitShape, fitText, fitting, measureText, offsetAt, placeOf, selectionRects, tableEdges, textAt, type Fit, type Fitting, type SlideCaret, type TextPlace,
} from './text.ts';
export { hitTest, type Hit, type HitOptions } from './hit.ts';
