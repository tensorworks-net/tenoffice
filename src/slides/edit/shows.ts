// Custom shows: some of the slides, under a name, in an order of their own.
import { Draft, newNumber } from '../../core/drawing/edit/index.ts';
import type { Edit } from '../../core/document/op.ts';
import type { CustomShow, Presentation } from '../model.ts';

// Makes a show of slides by their ids, or changes the one with this id. A slide may be in it more than once.
export function setShow<S>(document: Presentation, selection: S, { name, slides }: Partial<Pick<CustomShow, 'name' | 'slides'>>, id?: string): Edit<S> {
  const draft = new Draft(document), { customShows = [] } = document, index = customShows.findIndex((show) => show.id === id);
  const known = new Set(document.slides.map((slide) => slide.id)), wanted = slides?.filter((slide) => known.has(slide));
  if (index >= 0) {
    if (name) draft.set(['customShows', index, 'name'], name);
    if (wanted) draft.become(['customShows', index, 'slides'], wanted);
  } else if (id === undefined) {
    const show: CustomShow = { id: newNumber(1), name: name ?? `Custom Show ${customShows.length + 1}`, slides: wanted ?? [] };
    if (document.customShows) draft.insert(['customShows'], customShows.length, [show]);
    else draft.set(['customShows'], [show]);
  }
  return { ops: draft.ops, selection };
}

export function removeShow<S>(document: Presentation, selection: S, id: string): Edit<S> {
  const draft = new Draft(document), index = (document.customShows ?? []).findIndex((show) => show.id === id);
  if (index >= 0) draft.remove(['customShows'], index);
  return { ops: draft.ops, selection };
}
