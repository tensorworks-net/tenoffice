// Slicers: a caption, and buttons for what a column of a table or a field of pivot tables can be filtered by.
import { type Item, type Rect, rectPath, type Scene } from '../../../core/paint/scene.ts';
import type { Slicer, TableStyle } from '../../model.ts';
import type { Looks } from '../look.ts';
import { PIXEL } from '../sizes.ts';
import type { SlicerButton } from './buttons.ts';
import { box, EDGE, GAP, paintPane, scrollBar, textIn } from './pane.ts';
import { slicerStyle } from './style.ts';
import { paintTimeline } from './timeline.ts';

const BAR = 11 * PIXEL;

// Where its buttons are, as many of them as are in sight, and how long all are together.
export function placeButtons({ columns = 1, rowHeight = 19 }: Slicer, count: number, room: Rect): { readonly boxes: readonly Rect[]; readonly length: number; readonly overflows: boolean } {
  const step = rowHeight + GAP, length = Math.ceil(count / columns) * step, overflows = length - GAP > room.height + 1, boxes: Rect[] = [];
  const width = (room.width - (overflows ? BAR + GAP : 0) - (columns - 1) * GAP) / columns;
  for (let i = 0; i < count && width > 0; i++) {
    const y = room.y + Math.floor(i / columns) * step;
    if (y > room.y + room.height) break;
    boxes.push({ x: room.x + (i % columns) * (width + GAP), y, width, height: rowHeight });
  }
  return { boxes, length, overflows };
}

type TableStyles = Readonly<Record<string, TableStyle>> | undefined;

export function paintSlicer(slicer: Slicer, buttons: readonly SlicerButton[], frame: Rect, looks: Looks, tableStyles: TableStyles): Scene {
  const { style: name = 'SlicerStyleLight1', items } = slicer, style = slicerStyle(name, tableStyles, looks);
  if (items.from === 'dates') return paintTimeline(slicer, items, frame, looks, style);
  const { scene, room } = paintPane(slicer, frame, looks, style, buttons.some(({ chosen }) => !chosen));
  const { boxes, length, overflows } = placeButtons(slicer, buttons.length, room), shown: Item[] = [];
  for (const [i, button] of boxes.entries()) {
    const { text, chosen, empty } = buttons[i]!, { width } = button;
    const part = `${chosen ? 'selected' : 'unselected'}ItemWith${empty ? 'No' : ''}Data`;
    const label = { ...button, x: button.x + 6 * PIXEL, width: Math.max(1, width - 12 * PIXEL) };
    shown.push(...box(button, style.fill(part), style.edge(part)), ...textIn(label, text, style.text(part), looks));
  }
  const clip = { x: room.x - PIXEL, y: room.y - PIXEL, width: room.width + 2 * PIXEL, height: room.height + EDGE };
  scene.push({ type: 'group', items: shown, clip: rectPath(clip) });
  if (overflows) {
    const track = { ...room, x: room.x + room.width - BAR, width: BAR };
    scene.push(...scrollBar(track, { height: Math.max(BAR, (track.height * track.height) / length) }));
  }
  return scene;
}
