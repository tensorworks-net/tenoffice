// Custom shows: some of the slides, under a name, in an order of their own.
import { Draft, newNumber } from '../../core/drawing/edit/index.ts';
import type { Edit } from '../../core/document/op.ts';
import { thereIs } from '../../core/error.ts';
import type { CustomShow, Presentation } from '../model.ts';

function placeOf({ customShows = [] }: Presentation, id: string): number {
  const index = customShows.findIndex((show) => show.id === id);
  return thereIs(index < 0 ? undefined : index, `show '${id}'`);
}

// Makes a show of slides by their ids, or changes the one with this id. A slide may be in it more than once.
export function setShow<S>(document: Presentation, selection: S, { name, slides }: Partial<Pick<CustomShow, 'name' | 'slides'>>, id?: string): Edit<S> {
  const draft = new Draft(document), { customShows = [] } = document, index = id === undefined ? -1 : placeOf(document, id);
  const known = new Set(document.slides.map((slide) => slide.id)), wanted = slides?.filter((slide) => known.has(slide));
  if (index >= 0) {
    if (name) draft.set(['customShows', index, 'name'], name);
    if (wanted) draft.become(['customShows', index, 'slides'], wanted);
  } else {
    const show: CustomShow = { id: newNumber(1), name: name ?? `Custom Show ${customShows.length + 1}`, slides: wanted ?? [] };
    if (document.customShows) draft.insert(['customShows'], customShows.length, [show]);
    else draft.set(['customShows'], [show]);
  }
  return { ops: draft.ops, selection };
}

export function removeShow<S>(document: Presentation, selection: S, id: string): Edit<S> {
  const draft = new Draft(document);
  draft.remove(['customShows'], placeOf(document, id));
  const selectionOfShow = document.show?.slides;
  if (selectionOfShow && 'show' in selectionOfShow && selectionOfShow.show === id) draft.set(['show', 'slides'], undefined);
  return { ops: draft.ops, selection };
}
