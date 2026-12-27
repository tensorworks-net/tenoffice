// How many rows and columns a new table is to have, shown by pointing.
import { h, setAttribute } from './dom.ts';

const STEPS: ReadonlyMap<string, readonly [number, number]> = new Map([['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]]]);

export function sizePicker(columns: number, rows: number, pick: (columns: number, rows: number) => void): HTMLElement {
  const cells = Array.from({ length: columns * rows }, () => h('i', {})), grid = h('div', { class: 'to-sizes', style: { '--columns': `${columns}` }, tabindex: '0', role: 'img', 'data-first': true }, ...cells);
  const said = h('div', { class: 'to-heading', role: 'status', style: { 'text-align': 'center' } });
  let across = 1, down = 1;
  const show = (x: number, y: number): void => {
    [across, down] = [Math.max(1, Math.min(columns, x)), Math.max(1, Math.min(rows, y))];
    for (const [i, cell] of cells.entries()) setAttribute(cell, 'data-in', i % columns < across && Math.floor(i / columns) < down);
    said.textContent = `${across} × ${down}`;
    setAttribute(grid, 'aria-label', `${across} columns, ${down} rows`);
  };
  const at = ({ clientX, clientY }: MouseEvent): void => {
    const { left, top, width, height } = grid.getBoundingClientRect();
    show(Math.ceil((clientX - left - 6) / ((width - 12) / columns)), Math.ceil((clientY - top - 4) / ((height - 8) / rows)));
  };
  grid.addEventListener('pointermove', at);
  grid.addEventListener('pointerdown', (event) => { event.preventDefault(); at(event); grid.setPointerCapture?.(event.pointerId); });
  grid.addEventListener('pointerup', () => { pick(across, down); });
  grid.addEventListener('keydown', (event) => {
    const by = STEPS.get(event.key);
    if (by) show(across + by[0], down + by[1]);
    else if (event.key === 'Enter' || event.key === ' ') pick(across, down);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  show(3, 3);
  return h('div', {}, grid, said);
}
