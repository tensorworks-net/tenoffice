// What a click on a slicer or a timeline is for, by where.
import type { Rect } from '../../../core/paint/scene.ts';
import type { SheetDrawing, Slicer, SlicerItems, Workbook } from '../../model.ts';
import { frameOfDrawing } from '../anchors.ts';
import { cellsFor } from '../drawings.ts';
import type { SheetEnvironment } from '../environment.ts';
import type { SheetGeometry } from '../geometry.ts';
import { looksOf } from '../look.ts';
import { buttonsOf } from './buttons.ts';
import { placeButtons } from './paint.ts';
import { clearButton, roomIn } from './pane.ts';
import { placePeriods, scrolledTo, textOf } from './timeline.ts';

type Level = Extract<SlicerItems, { readonly from: 'dates' }>['level'];

export type SlicerPress =
  | { readonly does: 'choose'; readonly text: string }                           // of a button: alone, or besides the others
  | { readonly does: 'clear' }                                                   // all is shown again
  | { readonly does: 'dates'; readonly start: string; readonly end: string }     // a period of a timeline, by its first and last day
  | { readonly does: 'level' }                                                   // which one is to be asked: `withLevel`
  | { readonly does: 'scroll'; readonly to: number | string; readonly drags?: number }; // `Slicer.first`, or `scroll` of a timeline. `drags`: as for a control

const holds = ({ x, y, width, height }: Rect, px: number, py: number): boolean => px >= x && px <= x + width && py >= y && py <= y + height;
const within = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

// Undefined: there it is a drawing like any other. `drags`: of the click that is dragged on.
export function slicerAt(
  workbook: Workbook, index: number, geometry: SheetGeometry, item: SheetDrawing, x: number, y: number, environment: SheetEnvironment, drags?: number,
): SlicerPress | undefined {
  const { slicer } = item, looks = looksOf(workbook, environment.fonts), frame = frameOfDrawing(item, geometry);
  if (!slicer) return undefined;
  const { caption, items } = slicer, room = roomIn(caption, frame, looks);
  if (drags === undefined && caption !== undefined && holds(clearButton(frame, looks), x, y)) return { does: 'clear' };
  if (items.from === 'dates') {
    const { level, names, periods, track, thumb } = placePeriods(items, room, looks);
    if (drags === undefined && level && holds(level, x, y)) return { does: 'level' };
    if (track && thumb && (drags !== undefined || holds(track, x, y))) {
      const at = drags ?? (x >= thumb.x && x <= thumb.x + thumb.width ? x - thumb.x : thumb.width / 2);
      return { does: 'scroll', to: scrolledTo(items, within((x - at - track.x) / track.width, 0, 1 - thumb.width / track.width)), drags: at };
    }
    const period = y >= names && y <= room.y + room.height ? periods.find((one) => x >= one.x && x < one.x + one.width) : undefined;
    return period && { does: 'dates', start: textOf(period.from), end: textOf(period.after - 1) };
  }
  const buttons = buttonsOf(slicer, cellsFor(workbook, index, geometry, environment)), { boxes, most, track, thumb } = placeButtons(slicer, buttons.length, room);
  if (track && thumb && (drags !== undefined || holds(track, x, y))) {
    const at = drags ?? (y >= thumb.y && y <= thumb.y + thumb.height ? y - thumb.y : thumb.height / 2), way = track.height - thumb.height;
    return { does: 'scroll', to: way > 0 ? Math.round(within((y - at - track.y) / way, 0, 1) * most) : 0, drags: at };
  }
  const button = holds(room, x, y) ? boxes.find((one) => holds(one, x, y)) : undefined;
  return button && { does: 'choose', text: buttons[button.index]!.text };
}

// The slicer after that. What is chosen by buttons is said by what they filter, and not here.
export function pressedSlicer(slicer: Slicer, press: SlicerPress): Slicer {
  const { items } = slicer;
  if (items.from !== 'dates') return press.does === 'scroll' ? { ...slicer, first: Number(press.to) } : slicer;
  const { chosen, scroll = chosen?.start ?? items.start, ...rest } = items; // it stays where it is, whatever is chosen
  if (press.does === 'scroll') return { ...slicer, items: { ...items, scroll: String(press.to) } };
  if (press.does === 'clear') return { ...slicer, items: { ...rest, scroll } };
  return press.does === 'dates' ? { ...slicer, items: { ...rest, scroll, chosen: { start: press.start, end: press.end } } } : slicer;
}
export const withLevel = (slicer: Slicer, level: Level): Slicer =>
  (slicer.items.from === 'dates' ? { ...slicer, items: { ...slicer.items, level, scroll: slicer.items.scroll ?? slicer.items.chosen?.start ?? slicer.items.start } } : slicer);
