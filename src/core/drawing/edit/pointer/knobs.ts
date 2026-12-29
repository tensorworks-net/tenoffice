// The two knobs at the ends of selected text, by which a finger takes them somewhere else.
import type { Rgba } from '../../../color.ts';
import type { Scene } from '../../../paint/scene.ts';
import { select, type TextRange, type TextSelection } from '../../../text/edit/index.ts';
import type { Point } from '../transform.ts';
import { paintKnob } from './paint.ts';

export interface Knob {
  readonly selection: TextSelection;       // with the end that it is at as its focus
  readonly at: Point;                      // its middle
  readonly line: readonly [from: Point, to: Point];
}
const RADIUS = 7;                          // pixels

// `caretAt`: the caret before or after a letter, from its top to its foot.
export const knobsFor = ({ path, from, to }: TextRange, caretAt: (offset: number, side: -1 | 1) => { readonly from: Point; readonly to: Point } | undefined, zoom: number): Knob[] => ([[to, from, 1], [from, to, -1]] as const).flatMap(([anchor, focus, side]) => {
  const caret = caretAt(focus, side);
  if (!caret) return [];
  const { from: top, to: foot } = caret, long = Math.hypot(foot[0] - top[0], foot[1] - top[1]) || 1, on = RADIUS / zoom / long;
  return [{ selection: select(path, anchor, focus), at: [foot[0] + (foot[0] - top[0]) * on, foot[1] + (foot[1] - top[1]) * on], line: [top, foot] }];
});

export const paintKnobs = (knobs: readonly Knob[], zoom: number, color: Rgba): Scene => knobs.flatMap(({ at, line }) => paintKnob(at, line, RADIUS / zoom, color));
