// What becomes of a form control that is clicked, by where: whoever does it needs to know nothing of boxes, limits and steps.
import type { Rect } from '../../../core/paint/scene.ts';
import { entryOf } from '../../../core/entries.ts';
import type { SheetDrawing, Workbook } from '../../model.ts';
import { frameOfDrawing } from '../anchors.ts';
import { textAt } from '../cell-text.ts';
import { cellsFor } from '../drawings.ts';
import type { SheetEnvironment } from '../environment.ts';
import type { SheetGeometry } from '../geometry.ts';
import { looksOf } from '../look.ts';
import { PIXEL } from '../sizes.ts';
import type { ControlPress } from './change.ts';
import { type BarParts, limitsOf, listBar, scrollParts, spinButtons } from './parts.ts';
import { settingsOf } from './settings.ts';
import { checkedIn, controlState, type ControlState, ENTRY, listOf, numberIn, selectedIn } from './state.ts';

const holds = ({ x, y, width, height }: Rect, px: number, py: number): boolean => px >= x && px <= x + width && py >= y && py <= y + height;
const within = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

interface At {
  readonly state: ControlState;
  readonly box: Rect;
  readonly x: number;
  readonly y: number;
  readonly height: number;                 // of an entry
  readonly drags: number | undefined;
}

// How far a bar is after a click on it, or with its thumb dragged there.
function along({ lies, less, more, track, thumb }: BarParts, { x, y, drags }: At, now: number, { low, high, step, page }: ReturnType<typeof limitsOf>): { readonly to: number; readonly drags?: number } {
  const at = lies ? x : y, start = (rect: Rect): number => (lies ? rect.x : rect.y), size = (rect: Rect): number => (lies ? rect.width : rect.height);
  const to = (value: number): { readonly to: number } => ({ to: within(value, low, high) }), middle = thumb && start(thumb) + size(thumb) / 2;
  if (drags !== undefined && thumb) {
    const room = size(track) - size(thumb), part = room > 0 ? (at - drags - start(track) - size(thumb) / 2) / room : 0;
    return { ...to(Math.round(low + within(part, 0, 1) * (high - low))), drags };
  }
  if (at < start(track)) return to(now - step);
  if (at > start(more) && size(less) > 0) return to(now + step);
  if (middle === undefined || Math.abs(at - middle) <= size(thumb!) / 2) return { to: now, ...(middle !== undefined && { drags: at - middle }) };
  return to(at < middle ? now - page : now + page);
}

function onList(at: At): ControlPress {
  const { state, box, x, y, height } = at, { count, first, settings: { seltype } } = state, bar = listBar(box, state, height);
  if (x >= bar.less.x || at.drags !== undefined) {
    const rows = Math.max(1, Math.floor(box.height / height)), { to, drags } = along(bar, at, first, { low: 0, high: bar.hidden, step: 1, page: rows });
    return { ...(to !== first && { first: to }), ...(drags !== undefined && { drags }) };
  }
  const entry = first + Math.floor((y - box.y - PIXEL) / height) + 1;
  if (entry < 1 || entry > count) return {};
  if (seltype !== 'multi') return { value: seltype === 'extended' ? [entry] : entry };
  const chosen = new Set(selectedIn(state));
  if (!chosen.delete(entry)) chosen.add(entry);
  return { value: [...chosen].filter((one) => one > 0).sort((a, b) => a - b) };
}

function onScroll(at: At): ControlPress {
  const { state, box } = at, now = numberIn(state), { to, drags } = along(scrollParts(box, state), at, now, limitsOf(state));
  return { ...(to !== now && { value: to }), ...(drags !== undefined && { drags }) };
}

function onSpin({ state, box, x, y }: At): ControlPress {
  const { low, high, step } = limitsOf(state), now = numberIn(state), { more } = spinButtons(box, state);
  const value = within(now + (holds(more, x, y) ? step : -step), low, high);
  return value === now ? {} : { value };
}

const KINDS: Readonly<Record<string, (at: At) => ControlPress>> = {
  Button: () => ({}), CheckBox: ({ state }) => ({ value: checkedIn(state) !== 'Checked' }), Radio: () => ({ value: true }),
  Drop: () => ({ opens: true }), List: onList, Scroll: onScroll, Spin: onSpin,
};

// At a point of the sheet that is on the control. `drags`: of the click that is dragged on. Undefined: nothing can be done with it.
export function controlAt(
  workbook: Workbook, index: number, geometry: SheetGeometry, item: SheetDrawing, x: number, y: number, environment: SheetEnvironment, drags?: number,
): ControlPress | undefined {
  const box = frameOfDrawing(item, geometry), looks = looksOf(workbook, environment.fonts);
  const state = controlState(item, box.height, looks, cellsFor(workbook, index, geometry, environment));
  return entryOf(KINDS, state.settings['objectType'] ?? '')?.({ state, box, x, y, height: looks.of(ENTRY).line.height, drags });
}

// A group box is its line and what is written on that. All that is in it can be reached, even if it lies under it.
export const isBesideBox = (item: SheetDrawing, { x, y, width, height }: Rect, px: number, py: number): boolean =>
  settingsOf(item)['objectType'] === 'GBox' && px > x + 4 && px < x + width - 4 && py > y + 14 && py < y + height - 4;

// The texts to choose from in a drop-down or a list.
export function controlEntries(workbook: Workbook, index: number, item: SheetDrawing, environment: SheetEnvironment): string[] {
  const cells = cellsFor(workbook, index, undefined, environment), list = listOf(item, cells);
  return list ? Array.from({ length: list.count }, (_, i) => textAt(cells, list.sheet, list.top + i, list.left)) : [];
}
