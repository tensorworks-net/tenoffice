// Sections: names for stretches of slides. Each lists its slides, and together they list all of them in order.
import { Draft, newGuid, type DrawingSelection } from '../../core/drawing/edit/index.ts';
import type { Edit } from '../../core/document/op.ts';
import { thereIs } from '../../core/error.ts';
import type { Presentation, Section } from '../model.ts';
import { arranged } from '../sections.ts';
import { selectSlides, slidesIn, type SlideSelection } from './context.ts';

export { arranged };

// Puts the lists right after slides have come, gone or moved. Custom shows do without those that have gone.
export function follow(draft: Draft<Presentation>, wanted?: ReadonlyMap<string, number>): void {
  const { slides: all, sections, customShows = [] } = draft.document, known = new Set(all.map(({ id }) => id));
  if (sections) for (const [i, { slides }] of arranged(draft.document, wanted).entries()) draft.become(['sections', i, 'slides'], slides);
  for (const [i, { slides }] of customShows.entries()) for (const [j, id] of [...slides.entries()].reverse()) if (!known.has(id)) draft.remove(['customShows', i, 'slides'], j);
}

const sectionAt = ({ sections = [] }: Presentation, index: number): Section => thereIs(sections[index], `section ${index}`);
export const sectionOf = ({ sections = [] }: Presentation, slide: string): number => sections.findIndex(({ slides }) => slides.includes(slide));

// A section from the first of the selected slides on, up to where the next one begins. The slides before, if they were in
// none, get one as well.
export function addSection(document: Presentation, selection: SlideSelection, name = 'Untitled Section'): Edit<SlideSelection> {
  const first = slidesIn(document, selection)[0]?.index ?? document.slides.length, draft = new Draft(document);
  const ids = document.slides.map(({ id }) => id), made = (title: string, slides: readonly string[]): Section => ({ id: newGuid(), name: title, slides });
  if (!document.sections?.length) {
    draft.set(['sections'], [...(first > 0 ? [made('Default Section', ids.slice(0, first))] : []), made(name, ids.slice(first))]);
    return { ops: draft.ops, selection };
  }
  const at = first < ids.length ? Math.max(0, sectionOf(document, ids[first]!)) : document.sections.length - 1, slides: readonly string[] = document.sections[at]!.slides;
  const from = first < ids.length ? Math.max(0, slides.indexOf(ids[first]!)) : slides.length;
  draft.remove(['sections', at, 'slides'], from, slides.length - from);
  draft.insert(['sections'], at + 1, [made(name, slides.slice(from))]);
  return { ops: draft.ops, selection };
}

export function renameSection<S = DrawingSelection>(document: Presentation, selection: S, section: number, name: string): Edit<S> {
  const draft = new Draft(document);
  sectionAt(document, section);
  draft.set(['sections', section, 'name'], name);
  return { ops: draft.ops, selection };
}

// The slides stay, and are then in the section before it; those of the first in the next. `slides` takes them away too.
export function removeSection(document: Presentation, selection: SlideSelection, section: number, slides = false): Edit<SlideSelection> {
  const draft = new Draft(document), { sections = [] } = document, gone = sectionAt(document, section);
  if (slides) {
    const ids = new Set(gone.slides), indexes = document.slides.flatMap(({ id }, i) => (ids.has(id) ? i : []));
    for (const index of indexes.reverse()) draft.remove(['slides'], index);
  }
  if (sections.length > 1 && !slides) {
    const heir = section > 0 ? section - 1 : 1;
    draft.insert(['sections', heir, 'slides'], section > 0 ? sections[heir]!.slides.length : 0, gone.slides);
  }
  draft.remove(['sections'], section); // also the last one: to take the list away would take along what someone else makes at that moment
  if (slides) follow(draft);
  return { ops: draft.ops, selection: slides ? selectSlides(...(draft.document.slides.length ? [Math.min(document.slides.findIndex(({ id }) => id === gone.slides[0]), draft.document.slides.length - 1)].filter((i) => i >= 0) : [])) : selection };
}

export function removeAllSections<S>(document: Presentation, selection: S): Edit<S> {
  const draft = new Draft(document);
  draft.remove(['sections'], 0, document.sections?.length ?? 0); // as above
  return { ops: draft.ops, selection };
}

// Moves a section with its slides, before the one that is at `to` now.
export function moveSection(document: Presentation, selection: SlideSelection, section: number, to: number): Edit<SlideSelection> {
  const { sections = [], slides } = document, moved = sectionAt(document, section), target = to > section ? to - 1 : to;
  if (target === section || target < 0 || target >= sections.length) return { ops: [], selection };
  const draft = new Draft(document), order = sections.toSpliced(section, 1).toSpliced(target, 0, moved);
  const from = slides.findIndex(({ id }) => id === moved.slides[0]), before = order.slice(0, target).reduce((sum, { slides: ids }) => sum + ids.length, 0);
  if (from >= 0) draft.move(['slides'], from, moved.slides.length, before);
  draft.move(['sections'], section, 1, target);
  return { ops: draft.ops, selection: { slides: selection.slides.flatMap(({ path }) => { const now = draft.now(path); return now ? { path: now } : []; }) } };
}
