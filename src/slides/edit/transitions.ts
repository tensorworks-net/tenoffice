// How one slide gives way to the next.
import { Draft } from '../../core/drawing/edit/index.ts';
import type { Edit } from '../../core/document/op.ts';
import type { Patch } from '../../core/text/delta.ts';
import type { Presentation, Transition } from '../model.ts';
import { slidesIn, type SlideSelection } from './context.ts';

// Changes the transition of the selected slides. Another type does away with the options of the one before; null takes
// the transition away, though not the time after which the slide goes on by itself.
export function setTransition(document: Presentation, selection: SlideSelection, change: Patch<Transition> | null): Edit<SlideSelection> {
  const draft = new Draft(document);
  for (const { path, slide: { transition } } of slidesIn(document, selection)) {
    const at = [...path, 'transition'];
    if (change === null) {
      const { after, onClick } = transition ?? {};
      if (after === undefined && onClick === undefined) draft.set(at, undefined);
      else draft.patch(at, { type: 'none', options: undefined, duration: undefined, speed: undefined, sound: undefined, extra: undefined });
      continue;
    }
    const another = change.type !== undefined && change.type !== transition?.type;
    const values = Object.fromEntries(Object.entries(change).map(([key, value]) => [key, value ?? undefined]));
    draft.patch(at, { ...(!transition && { type: 'none' }), ...(another && { options: undefined, extra: undefined }), ...values });
  }
  return { ops: draft.ops, selection };
}

// Gives all slides the transition of the first that is selected.
export function transitionForAll(document: Presentation, selection: SlideSelection): Edit<SlideSelection> {
  const draft = new Draft(document), model = slidesIn(document, selection)[0]?.slide;
  if (model) for (const index of document.slides.keys()) draft.set(['slides', index, 'transition'], model.transition);
  return { ops: draft.ops, selection };
}
