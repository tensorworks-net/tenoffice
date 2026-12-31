// What painting the shapes of a page needs, beside the shapes.
import type { DrawingEnvironment } from '../../core/drawing/paint/environment.ts';
import { paintingWith } from '../../core/drawing/paint/load.ts';
import { shapeParagraphs } from '../../core/drawing/paint/paragraphs.ts';
import type { PageEnvironment } from '../../core/paint/pages.ts';
import type { VisioDocument } from '../model.ts';
import type { Printing } from '../resolve/pages.ts';
import { asianFonts, character, compatibility } from './typography.ts';

// Keep one and use it again: for another one everything is painted anew.
export interface VisioEnvironment extends PageEnvironment {
  readonly printing?: Printing;            // false: screen, true: paper, 'picture': visible and printable
}

const known = new WeakMap<VisioEnvironment, WeakMap<object, DrawingEnvironment>>();

export function environmentFor({ media }: VisioDocument, environment: VisioEnvironment): DrawingEnvironment {
  let all = known.get(environment);
  if (!all) known.set(environment, all = new WeakMap());
  let own = all.get(media);
  if (!own) {
    const made: DrawingEnvironment = {
      fonts: environment.fonts, ...(environment.hyphenate && { hyphenate: environment.hyphenate }), ...paintingWith(environment, media),
      paragraphs: (text, { box, width }) => shapeParagraphs(asianFonts(text), { styles: [], box, character, compatibility, ...(width !== undefined && { width }) }, made),
    };
    all.set(media, own = made);
  }
  return own;
}
