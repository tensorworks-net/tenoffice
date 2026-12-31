// Drawings to look at: pages as scenes, and what is where on them. The environment is
// `{ fonts, ...await loadPainters(drawing) }`.
import type { Page } from '../../core/paint/scene.ts';
import type { VisioDocument } from '../model.ts';
import type { VisioEnvironment } from './environment.ts';
import { sizeOf } from '../resolve/pages.ts';
import { pageCount } from '../resolve/preview.ts';
import { boardPage } from './board.ts';
import { headerFooter } from './header-footer.ts';
import { paintPage } from './paint.ts';

export { loadPainters, needsPainters } from '../../core/drawing/paint/load.ts';
export type { VisioEnvironment } from './environment.ts';
export { caretAt, hitTest, layoutAt, lineEdges, moveLine, offsetAt, selectionRects, type Caret, type Hit, type HitOptions } from './hit.ts';
export { measuring } from './measure.ts';
export { paintContents, paintPage, shapeText, type ShapeSource } from './paint.ts';
export { hiddenLayers, layersOf, matrixOnPage, pagesBehind, sizeOf, type PageSize } from '../resolve/pages.ts';

// Always the same one for an environment, or everything would be painted anew each time.
const papers = new WeakMap<VisioEnvironment, VisioEnvironment>();
function paperFor(environment: VisioEnvironment): VisioEnvironment {
  if (environment.printing !== undefined) return environment;
  let paper = papers.get(environment);
  if (!paper) papers.set(environment, paper = { ...environment, printing: true });
  return paper;
}

// All pages but those that only lie behind others, which are seen on these.
export function* pages(drawing: VisioDocument, environment: VisioEnvironment): Generator<Page> {
  const paper = paperFor(environment), front = drawing.pages.filter(({ background }) => !background);
  for (const [i, page] of front.entries()) {
    if (page.board) { yield boardPage(page, paintPage(drawing, page, paper)); continue; }
    const { width, height } = sizeOf(drawing, page);
    yield { width, height, scene: [...paintPage(drawing, page, paper), ...headerFooter(drawing, page, i + 1, pageCount(drawing, front.length), paper)], anchors: { [page.name]: [0, 0] } };
  }
}
