// Slicers: a caption, and buttons for what a column of a table or a field of pivot tables can be filtered by.
import { type Item, type Rect, rectPath, type Scene } from '../../../core/paint/scene.ts';
import type { Slicer, TableStyle } from '../../model.ts';
import type { Looks } from '../look.ts';
import { PIXEL } from '../sizes.ts';
import type { SlicerButton } from './buttons.ts';
import { box, EDGE, GAP, paintPane, textIn } from './pane.ts';
import { slicerStyle } from './style.ts';
import { paintTimeline } from './timeline.ts';

const BAR = 11 * PIXEL;

export function paintSlicer(slicer: Slicer, buttons: readonly SlicerButton[], frame: Rect, looks: Looks, tableStyles: Readonly<Record<string, TableStyle>> | undefined): Scene {
  const { style = 'SlicerStyleLight1', columns = 1, rowHeight = 19, items } = slicer, looksLike = slicerStyle(style, tableStyles, looks);
  if (items.from === 'dates') return paintTimeline(slicer, items, frame, looks, looksLike);
  const { scene, room } = paintPane(slicer, frame, looks, looksLike, buttons.some(({ chosen }) => !chosen));
  const rows = Math.ceil(buttons.length / columns), overflows = rows * (rowHeight + GAP) - GAP > room.height + 1, width = room.width - (overflows ? BAR + GAP : 0);
  const size = (width - (columns - 1) * GAP) / columns, shown: Item[] = [];
  for (const [i, { text, chosen, empty }] of buttons.entries()) {
    const y = room.y + Math.floor(i / columns) * (rowHeight + GAP);
    if (y > room.y + room.height || size <= 0) break;
    const part = `${chosen ? 'selected' : 'unselected'}ItemWith${empty ? 'No' : ''}Data`, button = { x: room.x + (i % columns) * (size + GAP), y, width: size, height: rowHeight };
    shown.push(...box(button, looksLike.fill(part), looksLike.edge(part)), ...textIn({ ...button, x: button.x + 6 * PIXEL, width: Math.max(1, size - 12 * PIXEL) }, text, looksLike.text(part), looks));
  }
  scene.push({ type: 'group', items: shown, clip: rectPath({ x: room.x - PIXEL, y: room.y - PIXEL, width: room.width + 2 * PIXEL, height: room.height + EDGE }) });
  if (overflows) {
    const track = { x: room.x + room.width - BAR, y: room.y, width: BAR, height: room.height };
    scene.push(...box(track, [240, 240, 240, 1]), ...box({ ...track, height: Math.max(BAR, (track.height * track.height) / (rows * (rowHeight + GAP))) }, [205, 205, 205, 1]));
  }
  return scene;
}
