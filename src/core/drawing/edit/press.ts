// What keys do while drawings are selected and nobody writes in them, the same in all three applications: `press` is what
// core/text/edit/input makes of a key, and an application gives it here as long as its selection is one of drawings.
import type { Edit, Path } from '../../document/op.ts';
import { entryOf } from '../../entries.ts';
import type { Press } from '../../text/edit/input/index.ts';
import { nudge, rotate } from './arrange.ts';
import { enterGroup, leaveGroup, nextDrawing, stretch, type Arrow, type StepOptions } from './keys.ts';
import type { DrawingSelection } from './places.ts';

export interface PressOptions extends StepOptions {
  readonly all?: readonly Path[];          // what Tab goes through, where drawings are in a text (`drawingPaths` of Word)
  readonly nudge?: (direction: Arrow, options: StepOptions) => Edit<DrawingSelection>; // where moving is something else (`nudgeDrawing` of Word)
}

const FINE = 1, TURN = 15;                  // points with Ctrl, and degrees
const TURNS: Readonly<Record<string, 1 | -1>> = { ArrowLeft: -1, ArrowRight: 1 };
const isArrow = (to: string): to is Arrow => to === 'left' || to === 'right' || to === 'up' || to === 'down';

// Undefined: nothing that is known here. F2, or Enter, goes into a group; for the application it is left to begin writing in what is
// none, to select nothing more with Escape, and to delete.
export function pressDrawings<D>(document: D, selection: DrawingSelection, press: Press, options: PressOptions = {}): Edit<DrawingSelection> | undefined {
  const to = (next: DrawingSelection | undefined): Edit<DrawingSelection> | undefined => next && { ops: [], selection: next };
  switch (press.does) {
    case 'tab': return to(nextDrawing(document, selection, options.all, press.back));
    case 'edit': return to(enterGroup(document, selection));
    case 'escape': return to(leaveGroup(document, selection));
    case 'move': {
      if (!isArrow(press.to)) return undefined;
      const how = { ...options, ...(press.reach && { step: FINE }) };
      return press.extend ? stretch(document, selection, press.to, how) : options.nudge?.(press.to, how) ?? nudge(document, selection, press.to, how);
    }
    default: return undefined;
  }
}

// Alt with left and right, which no press is, for browsers go back with it: to be asked first, of the event itself.
export function turnDrawings<D>(document: D, selection: DrawingSelection, { key, altKey, ctrlKey, metaKey }: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey'>, options: StepOptions = {}): Edit<DrawingSelection> | undefined {
  const by = altKey && !metaKey ? entryOf(TURNS, key) : undefined;
  return by && rotate(document, selection, by * (ctrlKey ? FINE : TURN), options);
}
