// The two knobs at the ends of selected text, by which a finger takes them somewhere else.
import type { Rgba } from '../../core/color.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import { paintKnob } from '../../core/drawing/edit/pointer/index.ts';
import type { Scene } from '../../core/paint/scene.ts';
import { equationOf, isCaret, rangeOf, select, type TextSelection } from '../../core/text/edit/index.ts';
import type { Presentation } from '../model.ts';
import { caretAt } from '../layout/index.ts';
import { laid, type SlideView } from './moving.ts';
import { areCells } from './selection.ts';

export interface Knob {
  readonly selection: TextSelection;       // with the end that it is at as its focus
  readonly at: Point;                      // its middle
  readonly line: readonly [from: Point, to: Point];
}
const RADIUS = 7;                          // pixels

export function knobsOf(view: SlideView, document: Presentation, selection: TextSelection, zoom: number): Knob[] {
  if (isCaret(selection) || areCells(selection) || equationOf(selection)) return [];
  const { path, from, to } = rangeOf(document, selection);
  return ([[to, from, 1], [from, to, -1]] as const).flatMap(([anchor, focus, side]) => {
    const caret = caretAt(view.sheet, laid(view, { path, offset: focus, side } as TextSelection['focus']), view.environment);
    if (!caret) return [];
    const { from: top, to: foot } = caret, long = Math.hypot(foot[0] - top[0], foot[1] - top[1]) || 1, on = RADIUS / zoom / long;
    return [{ selection: select(path, anchor, focus), at: [foot[0] + (foot[0] - top[0]) * on, foot[1] + (foot[1] - top[1]) * on], line: [top, foot] }];
  });
}

export const paintKnobs = (knobs: readonly Knob[], zoom: number, color: Rgba): Scene => knobs.flatMap(({ at, line }) => paintKnob(at, line, RADIUS / zoom, color));
