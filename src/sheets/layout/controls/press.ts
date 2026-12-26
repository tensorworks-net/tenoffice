// What becomes of a form control that is clicked, by where: whoever does it needs to know nothing of boxes, limits and steps.
import type { Rect } from '../../../core/paint/scene.ts';
import { entryOf } from '../../../core/entries.ts';
import { parseXml, serialize } from '../../../core/package/xml.ts';
import type { Scalar, SheetDrawing, Workbook } from '../../model.ts';
import { frameOfDrawing } from '../anchors.ts';
import { textAt } from '../cell-text.ts';
import { cellsFor } from '../drawings.ts';
import type { SheetEnvironment } from '../environment.ts';
import type { SheetGeometry } from '../geometry.ts';
import { looksOf } from '../look.ts';
import { PIXEL } from '../sizes.ts';
import { type BarParts, limitsOf, listBar, scrollParts, spinButtons } from './parts.ts';
import { checkedIn, controlState, type ControlState, ENTRY, linkOf, listOf, numberIn, optionsBeside, selectedIn, settingsOf } from './state.ts';

export interface ControlPress {
  // For a check box whether it is on, true for an option button, the number of a list's entry from 1 (or of all that are chosen then,
  // where there can be several), how far a scroll bar or a spinner is. Absent: there is nothing to set.
  readonly value?: boolean | number | readonly number[];
  readonly first?: number;                 // of the entries of a list in sight, from 0: it is scrolled
  readonly opens?: true;                   // the list of a drop-down is to be shown: `controlEntries`
  readonly drags?: number;                 // it is the thumb of a scroll bar, so far from its middle: `controlAt` with that says what it is dragged to
}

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

// ---- what is to be written ----

export interface ControlChange {
  readonly cell?: { readonly sheet: number; readonly row: number; readonly column: number; readonly value: Scalar }; // that it is linked with
  readonly controls: readonly { readonly item: number; readonly control: string }[]; // in the list of the sheet's drawings
}

export function controlChange(workbook: Workbook, index: number, item: SheetDrawing, { value, first }: ControlPress): ControlChange {
  const { drawings = [] } = workbook.sheets[index]!, controls: { item: number; control: string }[] = [], kind = settingsOf(item)['objectType'] ?? '';
  const set = (one: SheetDrawing, settings: Readonly<Record<string, string | undefined>>): void => {
    const root = parseXml(one.control!), { attributes } = root;
    if (Object.entries(settings).every(([name, now]) => entryOf(attributes, name) === now)) return;
    const all = Object.entries({ ...attributes, ...settings }).filter((entry): entry is [string, string] => entry[1] !== undefined);
    controls.push({ item: drawings.indexOf(one), control: serialize({ ...root, attributes: Object.fromEntries(all) }) });
  };
  if (first !== undefined) set(item, { val: String(first) });
  if (value === undefined) return { controls };
  const options = kind === 'Radio' ? optionsBeside(item, drawings) : undefined;
  if (options) for (const one of options) set(one, { checked: one === item ? 'Checked' : undefined });
  else if (kind === 'CheckBox') set(item, { checked: value === true ? 'Checked' : undefined });
  else if (typeof value === 'object') set(item, { multiSel: value.join(', ') || undefined, sel: value.length ? String(value[0]) : undefined });
  else set(item, { [kind === 'List' || kind === 'Drop' ? 'sel' : 'val']: String(value) });
  const link = typeof value === 'object' ? undefined : linkOf(item, { workbook, sheet: index });
  if (!link) return { controls };
  return { cell: { sheet: link.sheet, row: link.top, column: link.left, value: options ? options.indexOf(item) + 1 : value as boolean | number }, controls };
}
