// The text that is written into a cell, as it is seen in the cell and in the bar above the sheet: with the caret, what is selected of it,
// and the places that a formula names in the colors that they have on the sheet. What is typed goes to the document's own field, so
// this only shows it, and says between which letters the pointer is.
import type { WrittenPlace } from '../../sheets/input/places.ts';
import { h } from '../kit/dom.ts';

export interface WrittenText {
  readonly text: string;
  readonly from: number;
  readonly to: number;
  readonly places?: readonly Pick<WrittenPlace, 'at' | 'end' | 'color'>[];
  readonly hasCaret: boolean;
}

export interface Piece {
  readonly text: string;
  readonly color?: string | undefined;
  readonly isSelected: boolean;
  readonly at: number;
}

// Cut where something begins or ends.
export function piecesOf({ text, from, to, places = [] }: Omit<WrittenText, 'hasCaret'>): Piece[] {
  const cuts = [...new Set([0, from, to, text.length, ...places.flatMap(({ at, end }) => [at, end])])].filter((at) => at >= 0 && at <= text.length).sort((a, b) => a - b);
  return cuts.slice(0, -1).map((at, i) => {
    const end = cuts[i + 1]!, place = places.find((one) => one.at <= at && one.end >= end);
    return { at, text: text.slice(at, end), isSelected: from < to && at >= from && end <= to, ...(place && { color: `rgb(${place.color.slice(0, 3).join(' ')})` }) };
  });
}

// Letters and digits that hang together, for a double click.
export function wordAt(text: string, at: number): readonly [from: number, to: number] {
  const isPart = (letter: string | undefined): boolean => letter !== undefined && /[\p{L}\p{N}_.$]/u.test(letter);
  let from = at, to = at;
  while (isPart(text[from - 1])) from--;
  while (isPart(text[to])) to++;
  return [from, to];
}

export class Written {
  readonly element = h('div', { class: 'to-typed' });
  #nodes: readonly (readonly [node: Text, at: number])[] = [];
  #caret: HTMLElement | undefined;
  #length = 0;

  show(written: WrittenText): void {
    const nodes: [Text, number][] = [], { text, to, hasCaret } = written, content: Node[] = [];
    const caret = (this.#caret = hasCaret ? h('i', {}) : undefined);
    if (caret && !to) content.push(caret);
    for (const { text: letters, at, color, isSelected } of piecesOf(written)) {
      const node = document.createTextNode(letters);
      nodes.push([node, at]);
      content.push(color || isSelected ? h(isSelected ? 'mark' : 'span', { ...(color && { style: { '--place': color } }) }, node) : node);
      if (caret && to && at + letters.length === to) content.push(caret);
    }
    if (!text || text.endsWith('\n')) content.push(document.createTextNode('\u200b')); // or the last line would have no height
    this.element.replaceChildren(...content);
    this.#nodes = nodes;
    this.#length = text.length;
  }

  get caret(): HTMLElement | undefined { return this.#caret; }

  // Before which letter the pointer is, by where the letters are.
  at({ clientX: x, clientY: y }: { readonly clientX: number; readonly clientY: number }): number {
    const range = document.createRange();
    let last = 0;
    for (const [node, start] of this.#nodes) {
      for (let i = 0; i < node.length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const rect = range.getClientRects()[0];
        if (!rect) continue;
        if (rect.top > y) return last;
        if (y <= rect.bottom && x < rect.left + rect.width / 2) return start + i;
        last = start + i + (node.data[i] === '\n' ? 0 : 1);
      }
    }
    return this.#length;
  }
}

// The caret goes where the pointer is, further with Shift or while it is dragged; two clicks are for a word, three for all.
export function listenToPointer(written: Written, element: HTMLElement, { text, from, select }: { readonly text: () => string; readonly from: () => number; readonly select: (from: number, to: number) => void }, signal: AbortSignal): void {
  let start: number | undefined;
  element.addEventListener('mousedown', (event) => {
    if (event.button) return;
    event.preventDefault();
    event.stopPropagation();
    const at = written.at(event), all = text();
    if (event.detail === 2) select(...wordAt(all, at));
    else if (event.detail > 2) select(0, all.length);
    else {
      start = event.shiftKey ? from() : at;
      select(Math.min(start, at), Math.max(start, at));
    }
  }, { signal });
  window.addEventListener('mousemove', (event) => {
    if (start === undefined || !(event.buttons & 1)) return;
    const at = written.at(event);
    select(Math.min(start, at), Math.max(start, at));
  }, { signal });
  window.addEventListener('mouseup', () => { start = undefined; }, { signal });
}
