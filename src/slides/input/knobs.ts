// The knobs of the text that is selected on a slide.
import { knobsFor, type Knob } from '../../core/drawing/edit/pointer/index.ts';
import { equationOf, isCaret, rangeOf, type TextSelection } from '../../core/text/edit/index.ts';
import type { Presentation } from '../model.ts';
import { caretAt } from '../layout/index.ts';
import { laid, type SlideView } from './moving.ts';
import { areCells } from './selection.ts';

export { paintKnobs, type Knob } from '../../core/drawing/edit/pointer/index.ts';

export function knobsOf(view: SlideView, document: Presentation, selection: TextSelection, zoom: number): Knob[] {
  if (isCaret(selection) || areCells(selection) || equationOf(selection)) return [];
  const range = rangeOf(document, selection);
  return knobsFor(range, (offset, side) => caretAt(view.sheet, laid(view, { path: range.path, offset, side } as TextSelection['focus']), view.environment), zoom);
}
