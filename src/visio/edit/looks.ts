// What shapes look like now, said as `setLook` takes it, for whoever shows that beside the buttons that change it; and how much is seen
// through them, which is in as many cells as a shape has colors.
import type { Color } from '../../core/color.ts';
import { toHex } from '../../core/color.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import type { Fill } from '../../core/drawing/model.ts';
import { placeOf } from '../formula/parse.ts';
import { fillOf, lineColorOf } from '../layout/fills.ts';
import { cellAt, type SheetView } from '../resolve/sheets.ts';
import { isLocked, pickedIn, plain, putCell, type Command } from './context.ts';
import { DASHES, leavesOf, type LineEnds } from './look.ts';

export interface LookNow {
  readonly fill: Fill;
  readonly line: { readonly color: Color; readonly width: number; readonly dash: string } | undefined; // undefined: there is none
  readonly ends: Required<LineEnds>;
  readonly rounding: number;               // points
  readonly opacity: number;                // 0 to 1
}

const INCH = 72, NAMES = new Map(Object.entries(DASHES).map(([name, number]) => [number, name]));

export function lookOf(view: SheetView): LookNow {
  const pattern = view.number('LinePattern', 1), [red, green, blue] = lineColorOf(view), fill = fillOf(view) ?? { type: 'none' as const };
  return {
    fill, ends: { begin: view.number('BeginArrow'), beginSize: view.number('BeginArrowSize', 2), end: view.number('EndArrow'), endSize: view.number('EndArrowSize', 2) },
    line: pattern ? { color: { rgb: toHex([red, green, blue, 1]).slice(0, 6) }, width: view.number('LineWeight') * INCH, dash: NAMES.get(pattern) ?? 'dash' } : undefined,
    rounding: view.number('Rounding') * INCH, opacity: 1 - (pattern ? view.number('LineColorTrans') : view.number('FillForegndTrans')),
  };
}

export const setOpacity: Command<[opacity: number]> = (drawing, selection, opacity) => {
  const draft = new Draft(drawing), through = plain(Math.max(0, Math.min(1, 1 - opacity)));
  for (const { path, view } of leavesOf(drawing, pickedIn(drawing, selection))) {
    if (isLocked(view, 'Format')) continue;
    for (const name of ['FillForegndTrans', 'FillBkgndTrans', 'LineColorTrans', ...(view.type === 'picture' ? ['Transparency'] : [])]) putCell(draft, path, placeOf(name), through);
    for (const row of view.rows('Character').length ? view.rows('Character') : ['0']) putCell(draft, path, cellAt('Character', row, 'ColorTrans'), through);
  }
  return { ops: draft.ops, selection };
};
