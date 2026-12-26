// The two knobs at the ends of selected text, by which a finger takes them somewhere else. Loaded when the first finger comes.
import { paintKnob } from '../../core/drawing/edit/pointer/index.ts';
import type { GripLook } from '../../core/drawing/edit/pointer/index.ts';
import type { Point } from '../../core/drawing/edit/transform.ts';
import type { Scene } from '../../core/paint/scene.ts';
import type { PagePoint } from '../../core/paint/stack.ts';
import { isCaret, rangeOf, select, textOf, type TextSelection } from '../../core/text/edit/index.ts';
import { locate } from '../../core/text/text.ts';
import { selectedCells } from '../edit/cells.ts';
import type { WordLayout } from '../layout/layout.ts';
import { caret } from '../layout/positions.ts';
import { chartAround, isDrawn, type WordSelection } from './selection.ts';

export interface Knob {
  readonly selection: TextSelection;       // with the end that it is at as its focus
  readonly page: number;
  readonly at: Point;                      // its middle
  readonly line: readonly [top: Point, foot: Point];
}
const RADIUS = 7, NEAR = 18;               // pixels

export function knobsOf(layout: WordLayout, selection: WordSelection, zoom: number): Knob[] {
  const { document } = layout;
  if (isDrawn(selection) || isCaret(selection) || selection.equation || chartAround(selection) || selectedCells(document, selection)) return [];
  const { path, from, to } = rangeOf(document, selection);
  // Who has selected a paragraph with its end sees the knob there, not before the next one.
  const last = locate(textOf(document, path), to).offset === 0 ? to - 1 : to;
  return ([[to, from, from, 1], [from, to, last, -1]] as const).flatMap(([anchor, focus, shown, side]) => {
    const place = caret(layout, { path, offset: shown }, side);
    if (!place) return [];
    const { page, x, y, height, angle } = place, turned = (angle * Math.PI) / 180, down = (by: number): Point => [x - Math.sin(turned) * by, y + Math.cos(turned) * by];
    return [{ selection: select(path, anchor, focus), page, at: down(height + RADIUS / zoom), line: [down(0), down(height)] }];
  });
}

// The one that a finger is on, and from there to the letters that it is for.
export function knobAt(layout: WordLayout, selection: WordSelection, { page, x, y }: PagePoint, zoom: number): { readonly knob: Knob; readonly lift: Point } | undefined {
  const away = ({ at }: Knob): number => Math.hypot(at[0] - x, at[1] - y);
  const [knob] = knobsOf(layout, selection, zoom).filter((knob) => knob.page === page && away(knob) <= NEAR / zoom).sort((a, b) => away(a) - away(b));
  if (!knob) return undefined;
  const [[left, top], [right, foot]] = knob.line;
  return { knob, lift: [(left + right) / 2 - x, (top + foot) / 2 - y] };
}

export const paintKnobs = (knobs: readonly Knob[], page: number, { zoom = 1, color = [38, 110, 230, 1] }: GripLook): Scene =>
  knobs.flatMap((knob) => (knob.page === page ? paintKnob(knob.at, knob.line, RADIUS / zoom, color) : []));
