// An editor for a presentation that several people can share. In a file of its own, for it brings in all that is only for several:
// whoever edits alone loads none of it (alone.ts).
import { applyAll } from '../../core/document/op.ts';
import { bornId, type Change, type ObjectId } from '../../core/edit/change.ts';
import type { Refused } from '../../core/edit/check.ts';
import { Editor, type EditorOptions } from '../../core/edit/editor.ts';
import { lastSeqOf } from '../../core/edit/typing.ts';
import type { Notes, Presentation } from '../model.ts';
import { repair } from './check.ts';
import { fits } from './fits.ts';
import { addToNotes } from './notes.ts';

// What a file has got wrong is put right first, the same way for everyone. Changes that nobody could lay out or write are refused.
export const editPresentation = <S = unknown>(presentation: Presentation, options?: EditorOptions<Presentation>): Editor<Presentation, S> =>
  new PresentationEditor<S>(applyAll(presentation, repair(presentation)), { ...options, fits: (place, value) => fits(place, value) && (options?.fits?.(place, value) ?? true) });

class PresentationEditor<S> extends Editor<Presentation, S> {
  #past = 0;                               // how many changes under one's own number have come from elsewhere: whoever made them has seen to those
  readonly #added = new Set<ObjectId>();   // notes of one's own that stand behind those of somebody else by now

  // Of two people who begin the notes of a slide without hearing of each other, the later ones are in the slide, and the others nowhere
  // to be seen. Whoever finds that theirs are gone writes them behind those that are there. Nobody else does, so they are there once.
  override merge(changes: Iterable<Change>): readonly Refused[] {
    const { slides } = this.document, refused = super.merge(this.#heard(changes));
    if (slides.some(({ notes }, i) => notes && notes !== this.document.slides[i]?.notes)) {
      for (const { now, notes } of this.#overruled()) {
        const index = this.at().find(now)?.[1], ops = typeof index === 'number' ? addToNotes(this.document, index, notes) : [];
        if (ops.length) this.apply(ops);
      }
    }
    return refused;
  }

  *#heard(changes: Iterable<Change>): Generator<Change> {
    const { client } = this, made = this.version[client] ?? 0;
    for (const change of changes) {
      if (change.client === client && lastSeqOf(change) > made) this.#past = Math.max(this.#past, lastSeqOf(change));
      yield change;
    }
  }

  // One's own notes that somebody else's have taken the place of who did not know of them, and what those are called.
  #overruled(): { readonly now: ObjectId; readonly notes: Notes }[] {
    const { registers, history } = this.at().inside;
    return [...registers].flatMap(([property, { entries, current }]) => {
      const own = property.endsWith('/notes') ? entries.findLast(({ by }) => by?.client === this.client && by.seq > this.#past && !by.off) : undefined;
      if (!own?.by || !own.value || !current.by || own === current || history.knew(current.by, own.by) || this.#added.has(bornId(own.id))) return [];
      this.#added.add(bornId(own.id));
      return [{ now: bornId(current.id), notes: own.value as Notes }];
    });
  }
}
