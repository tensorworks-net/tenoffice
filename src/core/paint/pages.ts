// The contract between a document and whatever wants to see all of it as it would be printed: PDF, thumbnails, the
// tools that compare renderings. `src/<application>/layout/index.ts` exports `pages`, which is a `Pages`.
import type { Presets } from '../drawing/geometry/presets.ts';
import type { Fonts } from '../fonts/fonts.ts';
import type { Page } from './scene.ts';

// What layout needs that is not in the document.
export interface PageEnvironment {
  readonly fonts: Fonts;
  readonly now?: Date;                     // for fields that show the date. Absent: they show what they were saved with
  readonly fileName?: string;
  readonly presets?: Presets;              // the shapes that have names: `await loadPresets()`. Absent: rectangles
}

// The pages in order. May be a generator, so that whoever wants the first page does not wait for the last.
export type Pages<D> = (document: D, environment: PageEnvironment) => Iterable<Page>;
