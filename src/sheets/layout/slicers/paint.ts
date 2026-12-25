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

type TableStyles = Readonly<Record<string, TableStyle>> | undefined;

export function paintSlicer(slicer: Slicer, buttons: readonly SlicerButton[], frame: Rect, looks: Looks, tableStyles: TableStyles): Scene {
  const { style: name = 'SlicerStyleLight1', columns = 1, rowHeight = 19, items } = slicer, style = slicerStyle(name, tableStyles, looks);
  if (items.from === 'dates') return paintTimeline(slicer, items, frame, looks, style);
  const { scene, room } = paintPane(slicer, frame, looks, style, buttons.some(({ chosen }) => !chosen));
  const step = rowHeight + GAP, length = Math.ceil(buttons.length / columns) * step, overflows = length - GAP > room.height + 1;
  const width = (room.width - (overflows ? BAR + GAP : 0) - (columns - 1) * GAP) / columns, shown: Item[] = [];
  for (const [i, { text, chosen, empty }] of buttons.entries()) {
    const button = { x: room.x + (i % columns) * (width + GAP), y: room.y + Math.floor(i / columns) * step, width, height: rowHeight };
    if (button.y > room.y + room.height || width <= 0) break;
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
