// What a chart looks like, and which part of it is at a point: for an application where somebody can select a title, an axis or a
// series, and change it with core/chart/edit. The chart itself is found as every drawing is, and the point is then taken into
// its box: `drawingAt` of word/layout gives the matrix, elsewhere it is `frameMatrix(frame)` of core/drawing/paint.
//
//   const { drawing, frame, matrix, path } = drawingAt(layout, page, x, y)!, { width, height } = frame;
//   const chart = layoutChart(drawing.chart, width, height, layout.context.environment);
//   const element = hitTest(chart, ...transformPoint(invertMatrix(matrix), x, y)), selection = { path, element };
//   const around = element && boundsOfElement(chart, element);        // where handles go
export type { ChartElement } from './elements.ts';
export type { ChartEnvironment } from './environment.ts';
export { boundsOfElement, elementsIn, hitTest } from './hit.ts';
export { layoutChart, type ChartLayout } from './paint.ts';
export { textIn, type PartText } from './texts.ts';
