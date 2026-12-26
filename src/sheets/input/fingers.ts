// The two knobs at the corners of the cells that are selected, by which a finger makes that larger or smaller. Whatever else a finger
// drags scrolls.
import { paintKnob } from '../../core/drawing/edit/pointer/paint.ts';
import type { Scene } from '../../core/paint/scene.ts';
import { wholeLines } from '../edit/lines.ts';
import { select, selected, type SheetSelection } from '../edit/selection.ts';
import { WHOLE_SHEET } from '../grid.ts';
import { rangeRect } from '../layout/geometry.ts';
import type { SheetHit } from '../layout/hit.ts';
import { type SheetWindow, toSheet, visibleParts } from '../layout/panes.ts';
import type { Workbook } from '../model.ts';

type Point = readonly [x: number, y: number];

export interface Knob {
  readonly at: Point;                      // its middle, on the sheet
  readonly from: SheetSelection;           // the cell, row or column across from it, which stays
  readonly hit: SheetHit;                  // what it is at
}
const RADIUS = 7, REACH = 22, GREEN = [33, 115, 70, 1] as const; // CSS pixels

// Those that can be seen. There are none around everything, or several ranges.
export function knobsOf(workbook: Workbook, selection: SheetSelection, window: SheetWindow): Knob[] {
  const { index, ranges: [range, ...more] } = selected(workbook, selection), { geometry, panes, zoom } = window;
  if (!range || more.length) return [];
  const { top, bottom, left, right } = range, isRows = left === 0 && right === WHOLE_SHEET.right, isColumns = top === 0 && bottom === WHOLE_SHEET.bottom;
  if (isRows && isColumns) return [];
  const { rect, name: pane } = panes.at(-1)!, middle = toSheet(panes.at(-1)!, zoom, rect.x + rect.width / 2, rect.y + rect.height / 2);
  const box = rangeRect(geometry, range), seen = visibleParts(window, range);
  return ([[top, left, bottom, right], [bottom, right, top, left]] as const).flatMap(([row, column, stayRow, stayColumn], i): Knob[] => {
    const isEnd = i === 1, isAtRight = isEnd !== geometry.rtl;
    if (!seen.some(({ edges }) => (isRows || (isAtRight ? edges.right : edges.left)) && (isColumns || (isEnd ? edges.bottom : edges.top)))) return [];
    // Those of whole rows and columns are in the middle of what is seen of them.
    const at: Point = [isRows ? middle[0] : box.x + (isAtRight ? box.width : 0), isColumns ? middle[1] : box.y + (isEnd ? box.height : 0)];
    if (!isRows && !isColumns) return [{ at, from: select(index, { top: stayRow, bottom: stayRow, left: stayColumn, right: stayColumn }), hit: { type: 'cell', row, column, pane } }];
    const [kind, line, stay] = isRows ? ['rows', row, stayRow] as const : ['columns', column, stayColumn] as const;
    return [{ at, from: select(index, wholeLines(kind, stay, stay)), hit: { type: 'heading', kind, index: line } }];
  });
}

// `scale`: CSS pixels for a point of the sheet.
export function knobAt(knobs: readonly Knob[], [x, y]: Point, scale: number): Knob | undefined {
  const away = ({ at }: Knob): number => Math.hypot(at[0] - x, at[1] - y) * scale;
  return knobs.filter((knob) => away(knob) <= REACH).sort((a, b) => away(a) - away(b))[0];
}

export const paintKnobs = (knobs: readonly Knob[], scale: number): Scene => knobs.flatMap(({ at }) => paintKnob(at, [at, at], RADIUS / scale, GREEN));
