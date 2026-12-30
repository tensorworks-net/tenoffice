// The others who have the same document open, over what one sees of it oneself: a frame around what they have selected, their caret, their
// pointer, and their name beside that. What of a document that is, each interface says, in pixels from the corner of the layer.
import { h, setStyle, svg } from './dom.ts';

export type Box = readonly [left: number, top: number, width: number, height: number];
export interface Seen {
  readonly name: string;
  readonly color: string;                  // '#7c3aed'
  readonly at: readonly [x: number, y: number]; // where their name is
  readonly boxes?: readonly Box[];         // around what they have selected
  readonly marks?: readonly Box[];         // letters that they have
  readonly caret?: readonly [x: number, y: number, height: number];
  readonly isPointer?: boolean;            // `at` is where they point
  readonly isBrief?: boolean;              // the name is gone after a moment, for it lies over what somebody reads
}

export const around = (boxes: readonly Box[]): Box => {
  const left = Math.min(...boxes.map(([x]) => x)), top = Math.min(...boxes.map(([, y]) => y));
  return [left, top, Math.max(...boxes.map(([x, , width]) => x + width)) - left, Math.max(...boxes.map(([, y, , height]) => y + height)) - top];
};

export class OthersLayer {
  readonly element = h('div', { class: 'to-others' });
  #drawn = '[]';

  show(others: readonly (Seen | undefined)[]): void {
    const seen = others.flatMap((one) => (one ? [rounded(one)] : [])), key = JSON.stringify(seen);
    if (key === this.#drawn) return;
    this.#drawn = key;
    this.element.replaceChildren(...seen.map(personOf));
  }
}

const half = (value: number): number => Math.round(value * 2) / 2;
const halves = ([left, top, width, height]: Box): Box => [half(left), half(top), half(width), half(height)];
const rounded = ({ at, boxes, marks, caret, ...one }: Seen): Seen => ({
  ...one, at: [half(at[0]), half(at[1])], ...(boxes && { boxes: boxes.map(halves) }), ...(marks && { marks: marks.map(halves) }), ...(caret && { caret: [half(caret[0]), half(caret[1]), half(caret[2])] }),
});

const ROOM = 5;                            // pixels that a name is to the left of what it is beside

function personOf({ name, color, at: [x, y], boxes = [], marks = [], caret, isPointer, isBrief }: Seen): HTMLElement {
  const person = h('div', { role: 'img', 'aria-label': name }), label = h('span', { 'data-brief': isBrief }, name);
  const put = (tag: 'i' | 'b' | 'u', [left, top, width, height]: Box): void => {
    const one = h(tag, {});
    setStyle(one, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    person.append(one);
  };
  setStyle(person, { '--of': color });
  for (const box of marks) put('b', box);
  for (const box of boxes) put('i', box);
  if (caret) put('u', [caret[0] - 1, caret[1], 2, caret[2]]);
  if (isPointer) {
    const pointer = svg('svg', { width: 17, height: 21, viewBox: '0 0 17 21' }, svg('path', { d: 'M1 1 16 12 9 13 5 20Z' }));
    setStyle(pointer, { left: `${x - 1}px`, top: `${y - 1}px` });
    person.append(pointer);
  }
  setStyle(label, { left: `clamp(2px, ${x + (isPointer ? 12 : -ROOM)}px, 100% - 11rem)`, top: `clamp(2px, ${y + (isPointer ? 16 : -26)}px, 100% - 24px)` });
  person.append(label);
  return person;
}
