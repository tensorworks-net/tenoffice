// An editor for a presentation that several people can share. In a file of its own, for it brings in all that is only for several:
// whoever edits alone loads none of it (alone.ts).
import { applyAll } from '../../core/document/op.ts';
import { Editor, type EditorOptions } from '../../core/edit/editor.ts';
import type { Presentation } from '../model.ts';
import { repair } from './check.ts';
import { fits } from './fits.ts';

// What a file has got wrong is put right first, the same way for everyone. Changes that nobody could lay out or write are refused.
export const editPresentation = <S = unknown>(presentation: Presentation, options?: EditorOptions<Presentation>): Editor<Presentation, S> =>
  new Editor<Presentation, S>(applyAll(presentation, repair(presentation)), { ...options, fits: (place, value) => fits(place, value) && (options?.fits?.(place, value) ?? true) });
