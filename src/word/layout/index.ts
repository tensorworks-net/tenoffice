// Lays Word documents out into pages.
import type { Pages } from '../../core/paint/pages.ts';
import type { WordDocument } from '../model.ts';
import { layoutDocument } from './layout.ts';
import { paintPage } from './paint.ts';

export { loadPainters } from '../../core/drawing/paint/load.ts';
export { layoutDocument, type WordLayout, type WordLayoutOptions } from './layout.ts';
export { paintPage } from './paint.ts';
export { authorColor, type Markup } from './inlines.ts';
export type { LaidPage } from './types.ts';
export { areasOf, type DrawingArea, type TableArea, type TextArea } from './areas.ts';
export { caret, lineEdges, moveLine, movePage, positionAt, selectionRects, type CaretPlace, type PlacedPosition,
  type PlacedRects } from './positions.ts';
export { commentAnchors, commentRects, drawingAt, drawingsOn, tableEdgeAt, tablesOn, type CommentAnchor, type TableHit } from './hits.ts';

// Page by page, except that a page that says how many there are has to wait for the last.
export const pages: Pages<WordDocument> = function* (document, { fonts, presets, charts, diagrams }) {
  const layout = layoutDocument(document, { fonts, ...(presets && { presets }), ...(charts && { charts }), ...(diagrams && { diagrams }) });
  for (let i = 0; layout.pageAt(i); i++) {
    if (layout.pages[i]!.usesTotals && !layout.complete) layout.finish();
    yield paintPage(layout.context, layout.pages[i]!);
  }
};
