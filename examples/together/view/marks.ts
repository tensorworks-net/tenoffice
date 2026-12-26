// What people have selected, and where they write, as elements over the picture of a document.
import type { Matrix, Rect } from '@tensorworks-net/tenoffice/core/paint';

type Tags = HTMLElementTagNameMap;
export const make = <K extends keyof Tags>(name: K, properties: Partial<Tags[K]> = {}): Tags[K] => Object.assign(document.createElement(name), properties);
export const element = <K extends keyof Tags>(name: K, className: string, parent: HTMLElement): Tags[K] => parent.appendChild(make(name, { className } as Partial<Tags[K]>));

// The sheets or slides to choose from. As long as they are the same they are not made anew, or a click could miss.
export function showTabs(tabs: HTMLElement, names: readonly string[], current: number, choose: (index: number) => void): void {
  const shown = JSON.stringify([names, current]);
  if (tabs.dataset['shown'] === shown) return;
  tabs.dataset['shown'] = shown;
  tabs.replaceChildren(...names.map((textContent, i) => make('button', { textContent, ariaPressed: `${i === current}`, onclick: () => { choose(i); } })));
}

const OWN = '#5a9bf5';                      // what one has selected oneself

// `at` is where the document begins, and `scale` how many pixels a point of it has.
export function selectedMark(marks: HTMLElement, rects: readonly Rect[], color = OWN, { at = [0, 0], scale = 1, matrix = [1, 0, 0, 1, 0, 0] }: {
  readonly at?: readonly [x: number, y: number]; readonly scale?: number; readonly matrix?: Matrix;
} = {}): void {
  const box = element('div', 'marks', marks);
  box.style.cssText = `left:${at[0]}px;top:${at[1]}px;transform:scale(${scale}) matrix(${matrix.join()})`;
  box.style.setProperty('--color', color);
  for (const { x, y, width, height } of rects) element('i', '', box).style.cssText = `left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
}

export function caretMark(marks: HTMLElement, { x, y, height, angle = 0 }: { readonly x: number; readonly y: number; readonly height: number; readonly angle?: number }, color = '#000000', name = ''): void {
  const line = element('div', 'caret', marks);
  line.style.cssText = `left:${x}px;top:${y}px;height:${height}px;rotate:${angle}deg`;
  line.style.setProperty('--color', color);
  if (name) element('b', '', line).textContent = name;
}
