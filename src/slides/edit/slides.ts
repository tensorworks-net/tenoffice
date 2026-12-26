// The slides of a presentation: new ones, copies, their order, their layout.
import { Draft, newGuid, newNumber } from '../../core/drawing/edit/index.ts';
import type { Edit } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { thereIs } from '../../core/error.ts';
import type { Presentation, Slide, SlideComment } from '../model.ts';
import { selectSlides, slidesIn, type SlideSelection } from './context.ts';
import { clear, relayout, shapesFor } from './placeholders.ts';
import { follow, sectionOf } from './sections.ts';

type Command<A extends readonly unknown[] = []> = (document: Presentation, selection: SlideSelection, ...rest: A) => Edit<SlideSelection>;

// ---- new ones ----

// The layout that a slide after this one gets: the same, but after a title slide that for content.
export function nextLayout({ slides, layouts, masters, masterOrder }: Presentation, after: number): string | undefined {
  const last = slides[after]?.layout ?? '', own = entryOf(layouts, last), master = entryOf(masters, own?.master ?? masterOrder[0] ?? '');
  if (own && own.type !== 'title') return last;
  return master?.layouts.find((id) => entryOf(layouts, id)?.type === 'obj') ?? master?.layouts.find((id) => id !== last && entryOf(layouts, id)) ?? (own ? last : Object.keys(layouts)[0]);
}

// After the last that is selected, or at the end.
export const addSlide: Command<[options?: { readonly layout?: string; readonly at?: number; readonly slide?: Partial<Slide> }]> = (document, selection, { layout, at, slide } = {}) => {
  const last = slidesIn(document, selection).at(-1)?.index ?? document.slides.length - 1, index = Math.min(at ?? last + 1, document.slides.length);
  const under = layout ?? nextLayout(document, index - 1);
  if (under === undefined) return { ops: [], selection };
  thereIs(entryOf(document.layouts, under), `layout '${under}'`);
  return bring(new Draft(document), index, [{ id: newNumber(), layout: under, shapes: shapesFor(document, under), ...slide }]);
};

// Puts slides in at a place, in the section of the one before.
export function bring(draft: Draft<Presentation>, index: number, slides: readonly Slide[]): Edit<SlideSelection> {
  const { document } = draft, before = document.slides[index - 1], section = before ? Math.max(0, sectionOf(document, before.id)) : 0;
  draft.insert(['slides'], index, slides);
  follow(draft, new Map(slides.map(({ id }) => [id, section])));
  return { ops: draft.ops, selection: selectSlides(...slides.map((_, i) => index + i)) };
}

// The copies come together after the last of the originals.
export const duplicateSlides: Command = (document, selection) => {
  const chosen = slidesIn(document, selection);
  return chosen.length ? bring(new Draft(document), chosen.at(-1)!.index + 1, chosen.map(({ slide }) => copyOf(slide))) : { ops: [], selection };
};

// With ids of its own for itself and its comments. Its shapes keep theirs, by which animations know them.
export const copyOf = (slide: Slide): Slide => ({ ...slide, id: newNumber(), ...(slide.comments && { comments: copyComments(slide.comments) }) });

// The older kind of comments is numbered for each author: at random, for others may be adding some of the same author's.
export const newCommentId = (author: string): string => (/^\d+$/.test(author) ? `${author}.${newNumber(1)}` : newGuid());

function copyComments(comments: readonly SlideComment[]): SlideComment[] {
  const ids = new Map(comments.map(({ id, author }) => [id, newCommentId(author)]));
  return comments.map((comment) => ({ ...comment, id: ids.get(comment.id)!, ...(comment.parent !== undefined && { parent: ids.get(comment.parent) ?? comment.parent }) }));
}

// ---- order ----

// Moves the selected slides together before the one that is at `to` now, into the section of the one that is then before
// them, unless `section` says another.
export const moveSlides: Command<[to: number, section?: number]> = (document, selection, place, section) => {
  const chosen = slidesIn(document, selection), draft = new Draft(document), to = Math.max(0, Math.min(document.slides.length, place));
  if (!chosen.length) return { ops: [], selection };
  const ids = new Set(chosen.map(({ slide }) => slide.id)), before = document.slides.slice(0, to).filter(({ id }) => !ids.has(id)).at(-1);
  const target = section ?? (before ? Math.max(0, sectionOf(document, before.id)) : 0);
  // From both sides towards the place, each time what lies nearest to it, so that nothing is moved twice.
  let start = to, end = to;
  for (const { index } of chosen.filter((other) => other.index < to).reverse()) draft.move(['slides'], index, 1, --start);
  for (const { index } of chosen.filter((other) => other.index >= to)) draft.move(['slides'], index, 1, end++);
  follow(draft, new Map([...ids].map((id) => [id, target])));
  return { ops: draft.ops, selection: selectSlides(...chosen.map((_, i) => start + i)) };
};

// ---- taking them away ----

// What is selected then is the slide that comes next.
export const deleteSlides: Command = (document, selection) => {
  const chosen = slidesIn(document, selection), draft = new Draft(document);
  if (!chosen.length) return { ops: [], selection };
  for (const { index } of chosen.toReversed()) draft.remove(['slides'], index);
  follow(draft);
  const left = document.slides.length - chosen.length;
  return { ops: draft.ops, selection: left ? selectSlides(Math.min(chosen[0]!.index, left - 1)) : { slides: [] } };
};

// ---- properties ----

// Hides the selected slides in the show; without saying which, all if one of them is seen, else none.
export const hideSlides: Command<[hidden?: boolean]> = (document, selection, hidden) => {
  const chosen = slidesIn(document, selection), draft = new Draft(document), on = hidden ?? chosen.some(({ slide }) => !slide.hidden);
  for (const { path } of chosen) draft.set([...path, 'hidden'], on || undefined);
  return { ops: draft.ops, selection };
};

export const renameSlide: Command<[name: string]> = (document, selection, name) => {
  const draft = new Draft(document);
  for (const { path } of slidesIn(document, selection).slice(0, 1)) draft.set([...path, 'name'], name.replace(/[\x00-\x1f]/g, ' ') || undefined);
  return { ops: draft.ops, selection };
};

// ---- layouts ----

// Gives them a layout, or the one they have anew: then everything is where it belongs again.
export const setSlideLayout: Command<[layout: string]> = (document, selection, layout) => {
  const draft = new Draft(document);
  thereIs(entryOf(document.layouts, layout), `layout '${layout}'`);
  for (const { path } of slidesIn(document, selection)) relayout(draft, path, layout);
  return { ops: draft.ops, selection };
};

// The placeholders look and stand as the layout says, and those that were deleted are back.
export const resetSlides: Command = (document, selection) => {
  const draft = new Draft(document);
  for (const { path, slide } of slidesIn(document, selection)) {
    clear(draft, path);
    relayout(draft, path, slide.layout);
  }
  return { ops: draft.ops, selection };
};

// Whether the drawings of the layout and the master are seen.
export const showMasterShapes: Command<[shown: boolean]> = (document, selection, shown) => {
  const draft = new Draft(document);
  for (const { path } of slidesIn(document, selection)) draft.set([...path, 'showMasterShapes'], shown ? undefined : false);
  return { ops: draft.ops, selection };
};
