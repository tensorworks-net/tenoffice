// What painting the shapes of a page needs, beside the shapes.
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { paintingWith } from '../../core/drawing/paint/load.ts';
import { shapeParagraphs } from '../../core/drawing/paint/paragraphs.ts';
import type { PageEnvironment } from '../../core/paint/pages.ts';
import type { VisioDocument } from '../model.ts';

// Keep one and use it again: for another one everything is painted anew.
export interface VisioEnvironment extends PageEnvironment {
  readonly printing?: boolean;             // layers and shapes that are not to be printed are left out
}

const known = new WeakMap<VisioEnvironment, WeakMap<object, DrawingEnvironment>>();

export function environmentFor({ media }: VisioDocument, environment: VisioEnvironment): DrawingEnvironment {
  let all = known.get(environment);
  if (!all) known.set(environment, all = new WeakMap());
  let own = all.get(media);
  if (!own) {
    const made: DrawingEnvironment = {
      fonts: environment.fonts, ...(environment.hyphenate && { hyphenate: environment.hyphenate }), ...paintingWith(environment, media),
      paragraphs: (text, { box, width }) => shapeParagraphs(text, { styles: [], box, ...(width !== undefined && { width }) }, made),
    };
    all.set(media, own = made);
  }
  return own;
}
