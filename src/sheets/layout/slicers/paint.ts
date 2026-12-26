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

export interface PlacedButton extends Rect {
  readonly index: number;                  // among all
}
export interface ButtonPlaces {
  readonly boxes: readonly PlacedButton[]; // that are in sight
  readonly rows: number;
  readonly first: number;                  // row that is in sight
  readonly most: number;                   // that can be the first
  readonly track?: Rect;                   // of the scroll bar, if there are more than fit
  readonly thumb?: Rect;
}

export function placeButtons({ columns = 1, rowHeight = 19, first: asked = 0 }: Slicer, count: number, room: Rect): ButtonPlaces {
  const step = rowHeight + GAP, rows = Math.ceil(count / columns), fits = Math.max(1, Math.floor((room.height + GAP + 1) / step)), boxes: PlacedButton[] = [];
  const most = Math.max(0, rows - fits), first = Math.min(most, asked), overflows = most > 0;
  const width = (room.width - (overflows ? BAR + GAP : 0) - (columns - 1) * GAP) / columns;
  for (let index = first * columns; index < count && width > 0; index++) {
    const y = room.y + (Math.floor(index / columns) - first) * step;
    if (y > room.y + room.height) break;
    boxes.push({ x: room.x + (index % columns) * (width + GAP), y, width, height: rowHeight, index });
  }
  if (!overflows) return { boxes, rows, first, most };
  const track = { ...room, x: room.x + room.width - BAR, width: BAR }, height = Math.min(track.height, Math.max(BAR, (track.height * fits) / rows));
  return { boxes, rows, first, most, track, thumb: { ...track, y: track.y + (first / most) * (track.height - height), height } };
}

type TableStyles = Readonly<Record<string, TableStyle>> | undefined;

export function paintSlicer(slicer: Slicer, buttons: readonly SlicerButton[], frame: Rect, looks: Looks, tableStyles: TableStyles): Scene {
  const { style: name = 'SlicerStyleLight1', items } = slicer, style = slicerStyle(name, tableStyles, looks);
  if (items.from === 'dates') return paintTimeline(slicer, items, frame, looks, style);
  const { scene, room } = paintPane(slicer, frame, looks, style, buttons.some(({ chosen }) => !chosen));
  const { boxes, track, thumb } = placeButtons(slicer, buttons.length, room), shown: Item[] = [];
  for (const button of boxes) {
    const { text, chosen, empty } = buttons[button.index]!, { width } = button;
    const part = `${chosen ? 'selected' : 'unselected'}ItemWith${empty ? 'No' : ''}Data`;
    const label = { ...button, x: button.x + 6 * PIXEL, width: Math.max(1, width - 12 * PIXEL) };
    shown.push(...box(button, style.fill(part), style.edge(part)), ...textIn(label, text, style.text(part), looks));
  }
  const clip = { x: room.x - PIXEL, y: room.y - PIXEL, width: room.width + 2 * PIXEL, height: room.height + EDGE };
  scene.push({ type: 'group', items: shown, clip: rectPath(clip) });
  if (track && thumb) scene.push(...scrollBar(track, thumb));
  return scene;
}
