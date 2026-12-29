// The others who have the same drawing open: a frame around what they have selected, their pointer, and their name beside that. Where
// they are is told by `together.ts`, or whoever else sets `ui.others`.
import type { Rect } from '../../core/paint/scene.ts';
import { pickedIn } from '../../visio/edit/index.ts';
import type { Drawn } from '../../visio/input/drawn.ts';
import { isText, shapesIn, type ChartSelection } from '../../visio/input/index.ts';
import { h, setStyle, svg } from '../kit/dom.ts';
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

export class OthersLayer {
  readonly element = h('div', { class: 'to-others' });
  #drawn = '';

  show(ui: ChartUi, others: readonly Someone[]): void {
    const said = others.map((one) => this.#of(ui, one)), key = JSON.stringify(said);
    if (key === this.#drawn) return;
    this.#drawn = key;
    this.element.replaceChildren(...said.flatMap((one) => (one ? [personOf(one)] : [])));
  }

  #of(ui: ChartUi, { name, color, selection, point, page }: Someone): Seen | undefined {
    const { view, shown: document, sheet } = ui, isWriting = selection !== undefined && isText(selection), isHere = page === undefined || page === sheet?.id;
    const own = selection ? pickedIn(document, shapesIn(selection)).filter(({ path }) => path[1] === ui.index).map((picked) => ui.boxOf(picked)) : [];
    const boxes = own.length > MOST ? [around(own)] : own, [first] = boxes, pointer = point && isHere && !isWriting ? view.placeOf(point) : undefined;
    if (!first && !pointer) return undefined;
    const at = pointer ?? view.placeOf([first!.x, first!.y]);
    return {
      name: `${name}${isWriting ? ' is typing' : boxes.length ? ' is editing' : ''}`, color, at: rounded(at), isPointer: pointer !== undefined,
      boxes: boxes.map(({ x, y, width, height }) => { const [left, top] = view.placeOf([x, y]); return rounded([left - ROOM, top - ROOM, width * view.scale + 2 * ROOM, height * view.scale + 2 * ROOM]); }),
    };
  }
}

interface Seen { readonly name: string; readonly color: string; readonly at: readonly number[]; readonly isPointer: boolean; readonly boxes: readonly (readonly number[])[] }
const rounded = (numbers: readonly number[]): number[] => numbers.map((one) => Math.round(one * 2) / 2);

function around(boxes: readonly Rect[]): Rect {
  const x = Math.min(...boxes.map((box) => box.x)), y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
}

function personOf({ name, color, at: [x = 0, y = 0], isPointer, boxes }: Seen): HTMLElement {
  const person = h('div', { role: 'img', 'aria-label': name }), label = h('span', {}, name);
  setStyle(person, { '--of': color });
  for (const [left = 0, top = 0, width = 0, height = 0] of boxes) {
    const frame = h('i', {});
    setStyle(frame, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    person.append(frame);
  }
  if (isPointer) {
    const pointer = svg('svg', { width: 17, height: 21, viewBox: '0 0 17 21' }, svg('path', { d: 'M1 1 16 12 9 13 5 20Z' }));
    setStyle(pointer, { left: `${x - 1}px`, top: `${y - 1}px` });
    person.append(pointer);
  }
  setStyle(label, { left: `clamp(2px, ${x + (isPointer ? 12 : -ROOM)}px, 100% - 11rem)`, top: `clamp(2px, ${y + (isPointer ? 16 : -26)}px, 100% - 24px)` });
  person.append(label);
  return person;
}
