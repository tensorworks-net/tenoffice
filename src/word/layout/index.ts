// Lays Word documents out into pages.
import type { Pages } from '../../core/paint/pages.ts';
import type { WordDocument } from '../model.ts';
import type { accessPage } from './access/index.ts';
import type { Live } from './live.ts';
import { layoutDocument } from './layout.ts';
import { paintPage } from './paint.ts';

export { loadPainters, needsPainters, type Painters } from '../../core/drawing/paint/load.ts';
export { layoutDocument, type WordLayout, type WordLayoutOptions } from './layout.ts';
export { paginate, paginationOf } from './pagination.ts';
export { paintPage } from './paint.ts';
export type { Pageless } from './stretch.ts';
export { authorColor, type Markup } from './inlines.ts';
export type { LaidPage } from './types.ts';
export { areasOf, type DrawingArea, type TableArea, type TextArea } from './areas.ts';
export { caret, enterShape, leaveShape, lineEdges, lineStarts, moveLine, movePage, placedParagraph, positionAt, selectionRects, type CaretPlace, type PlacedParagraph, type PlacedPosition,
  type PlacedRects } from './positions.ts';
export { commentAnchors, commentRects, drawingAt, drawingsOn, tableEdgeAt, tablesOn, type CommentAnchor, type DrawingHit, type TableHit } from './hits.ts';

const NO_COMMENTS = { comments: false };     // they are not painted either

// Page by page, except that a page that says how many there are has to wait for the last.
export const pages: Pages<WordDocument, typeof accessPage, Live> = function* (document, environment) {
  const layout = layoutDocument(document, environment);
  for (let i = 0; layout.pageAt(i); i++) {
    if (layout.pages[i]!.totals) layout.finish();
    const painted = paintPage(layout.context, layout.pages[i]!), page = environment.live?.(layout, i, painted) ?? painted, access = environment.access?.(layout, i, NO_COMMENTS);
    yield access ? { ...page, access } : page;
  }
};
