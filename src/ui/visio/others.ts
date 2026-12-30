// The others who have the same drawing open: a frame around what they have selected, their pointer, and their name beside that. Where
// they are is told by `together.ts`, or whoever else sets `ui.others`.
import { pickedIn } from '../../visio/edit/index.ts';
import type { Drawn } from '../../visio/input/drawn.ts';
import { isText, shapesIn, type ChartSelection } from '../../visio/input/index.ts';
import { around, type Box, type Seen } from '../kit/others.ts';
import type { ChartUi } from './ui.ts';

export interface Someone {
  readonly name: string;
  readonly color: string;                  // '#7c3aed'
  readonly selection?: ChartSelection;
  readonly point?: readonly [x: number, y: number] | undefined; // on the page that they see, which is the one here if `page` is not said
  readonly page?: string | undefined;      // its `id`
  readonly drawn?: Drawn | undefined;      // what they are dragging, as it would be if they let go of it
}

const isPath = (value: unknown): boolean => Array.isArray(value) && value.length >= 4 && value.length < 64 && value[0] === 'pages' && value.every((key) => typeof key === 'string' || Number.isSafeInteger(key));
const isEnd = (value: unknown): boolean => typeof value === 'object' && value !== null && 'path' in value && isPath(value.path) && 'offset' in value && Number.isSafeInteger(value.offset);

// Whether something that has come from elsewhere is a selection of this application.
export function isChartSelection(value: unknown): value is ChartSelection {
  if (typeof value !== 'object' || value === null) return false;
  if ('shapes' in value) return Array.isArray(value.shapes) && value.shapes.every((one: unknown) => typeof one === 'object' && one !== null && 'path' in one && isPath(one.path));
  return 'anchor' in value && 'focus' in value && isEnd(value.anchor) && isEnd(value.focus);
}

const ROOM = 5;                            // pixels between a shape and the frame around it
const MOST = 60;                           // frames for one person: with more, one is around all of it

export function seenIn(ui: ChartUi, { name, color, selection, point, page }: Someone): Seen | undefined {
  const { view, shown: document, sheet } = ui, isWriting = selection !== undefined && isText(selection), isHere = page === undefined || page === sheet?.id;
  const own = selection ? pickedIn(document, shapesIn(selection)).filter(({ path }) => path[1] === ui.index).map((picked): Box => {
    const { x, y, width, height } = ui.boxOf(picked), [left, top] = view.placeOf([x, y]);
    return [left - ROOM, top - ROOM, width * view.scale + 2 * ROOM, height * view.scale + 2 * ROOM];
  }) : [];
  const boxes = own.length > MOST ? [around(own)] : own, [first] = boxes, pointer = point && isHere && !isWriting ? view.placeOf(point) : undefined;
  if (!first && !pointer) return undefined;
  return { name: `${name}${isWriting ? ' is typing' : first ? ' is editing' : ''}`, color, at: pointer ?? [first![0] + ROOM, first![1] + ROOM], boxes, ...(pointer && { isPointer: true }) };
}
