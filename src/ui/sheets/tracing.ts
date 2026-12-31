// Arrows over the sheet: from what a formula uses to where it is, from a cell to all that use it, and from where an error comes from. Asked
// for once more, they go a step further. They are of no file, and go along with their cells for as long as these are there.
import { PIXELS_PER_POINT } from '../../core/paint/show.ts';
import { select, selected, isOneCell } from '../../sheets/edit/selection.ts';
import type { CellAddress } from '../../sheets/formula/calculation.ts';
import { arrowsFrom, arrowsOfError, arrowsTo, hasError, type Arrow } from '../../sheets/formula/analysis/trace.ts';
import type { Area } from '../../sheets/formula/values.ts';
import type { CellRange } from '../../sheets/grid.ts';
import { rangeRect } from '../../sheets/layout/geometry.ts';
import { toWindow } from '../../sheets/layout/panes.ts';
import { areaName, areaOf } from '../../sheets/refs.ts';
import type { Workbook } from '../../sheets/model.ts';
import { h, onPress, setAttribute, setStyle, svg } from '../kit/dom.ts';
import type { SheetsUi } from './ui.ts';

export type Way = 'to' | 'from' | 'error'; // to the cell, from it, or to it by way of the errors
interface Traced { readonly way: Way; readonly kept: unknown; readonly levels: number }
interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
interface Drawn extends Arrow { readonly isWrong: boolean }
type Point = readonly [x: number, y: number];

const MOST = 2000;                         // arrows, more than which nobody can follow
const NAMED = 6;                           // places on other sheets that are named beside a cell
const INSET = 12, HEAD = 9, DOT = 3, BESIDE = 24, FAR = 4000; // pixels: from the left edge of a cell to where the arrows are, and so on

const NONE: Readonly<Record<Way, readonly [first: string, further: string]>> = {
  to: ['This formula uses no cells', 'There is nothing more that it uses'], from: ['No formula uses this cell', 'There is nothing more that uses it'], error: ['The error is in this cell itself', 'The error comes from there'],
};

export class Tracing {
  readonly #ui: SheetsUi;
  readonly #lines = [layer(), layer('wrong')] as const;
  readonly #element = h('div', { class: 'to-traces' }, svg('svg', { 'aria-hidden': 'true' }, ...this.#lines.map(({ group }) => group)));
  readonly #away = h('div', {});
  #traced: readonly Traced[] = [];
  #known: { readonly document: Workbook; readonly isDone: boolean; readonly traced: unknown; readonly arrows: readonly Drawn[] } | undefined;
  #named = '';

  constructor(ui: SheetsUi) {
    this.#ui = ui;
    this.#element.append(this.#away);
    ui.view.canvas.after(this.#element);
  }

  get isEmpty(): boolean { return this.#traced.length === 0; }
  clear(): void {
    this.#traced = [];
    this.#ui.view.later();
  }

  // Of the cell that is selected.
  trace(way: Way): void {
    const { selected: { index: sheet, active }, editor, kit, view } = this.#ui, cell = { sheet, row: active.row, column: active.column };
    const old = this.#traced.find((one) => { const at = one.way === way ? this.#cellOf(one) : undefined; return at?.sheet === sheet && at.row === cell.row && at.column === cell.column; });
    const levels = (old?.levels ?? 0) + 1, before = old ? this.#arrowsOf(way, cell, old.levels).length : 0;
    if (this.#arrowsOf(way, cell, levels).length === before) { kit.say(NONE[way][old ? 1 : 0]); return; }
    this.#traced = [...this.#traced.filter((one) => one !== old), { way, levels, kept: old?.kept ?? editor.keep(select(sheet, { top: cell.row, bottom: cell.row, left: cell.column, right: cell.column })) }];
    view.later();
  }

  #cellOf({ kept }: Traced): CellAddress | undefined {
    const { editor, document } = this.#ui, at = editor.restore(kept);
    if (!at || !('ranges' in at)) return undefined;
    const { index: sheet, active } = selected(document, at);
    return { sheet, ...active };
  }
  #arrowsOf(way: Way, cell: CellAddress, levels: number): readonly Arrow[] {
    const { calculation } = this.#ui;
    return way === 'error' ? arrowsOfError(calculation, cell) : (way === 'to' ? arrowsTo : arrowsFrom)(calculation, cell, levels, MOST);
  }

  // Worked out again after something has changed, and once more when all of that is calculated.
  get #arrows(): readonly Drawn[] {
    const { document, calculation, calculation: { done: isDone } } = this.#ui, known = this.#known, traced = this.#traced;
    if (known?.document === document && known.isDone === isDone && known.traced === traced) return known.arrows;
    const all = new Map<string, Drawn>(), wrong = new Map<string, boolean>();
    for (const one of traced) {
      const cell = this.#cellOf(one);
      if (!cell || !isDone && one.way === 'error') continue;
      for (const { from, to } of this.#arrowsOf(one.way, cell, one.levels)) {
        const source = [from.sheet, from.top, from.left, from.bottom, from.right].join(), name = `${source} ${to.sheet},${to.row},${to.column}`;
        if (!wrong.has(source)) wrong.set(source, isDone && hasError(calculation, from));
        if (all.size < MOST) all.set(name, { from, to, isWrong: wrong.get(source)! });
      }
    }
    const arrows = [...all.values()];
    this.#known = { document, isDone, traced, arrows };
    return arrows;
  }

  painted(): void {
    const { view, index } = this.#ui, { window: { cells } } = view, k = PIXELS_PER_POINT, arrows = this.isEmpty ? [] : this.#arrows;
    this.#element.hidden = !arrows.length;
    if (!arrows.length) return;
    // Not over the letters of the columns and the numbers of the rows.
    setStyle(this.#element, { 'clip-path': `inset(${cells.y * k}px ${Math.max(0, view.size.width - (cells.x + cells.width) * k)}px 0 ${cells.x * k}px)` });
    const boxes = new Map<string, Box>(), boxOf = ({ top, left, bottom, right }: CellRange): Box => {
      const name = [top, left, bottom, right].join();
      if (!boxes.has(name)) boxes.set(name, this.#boxOf({ top, left, bottom, right }));
      return boxes.get(name)!;
    };
    const drawn = this.#lines.map(() => ({ lines: [] as string[], heads: [] as string[], dots: new Set<string>(), frames: new Set<string>() })), away = new Map<string, { readonly box: Box; readonly isBefore: boolean; readonly places: Area[] }>();
    const isSeen = ({ x, y, width, height }: Box): boolean => x + width > cells.x * k && y + height > cells.y * k && x < view.size.width && y < view.size.height;
    for (const { from, to, isWrong } of arrows) {
      const look = drawn[isWrong ? 1 : 0]!, isHere = from.sheet === index, target = to.sheet === index ? boxOf(cellOf(to)) : undefined;
      if (isHere && !isOneCell(from)) look.frames.add(frameOf(boxOf(from)));
      if (isHere && target) {
        const start = pointIn(boxOf({ ...from, bottom: from.top, right: from.left })), end = pointIn(target), [line, head] = arrow(start, end);
        look.dots.add(dotAt(start));
        look.lines.push(line);
        look.heads.push(head);
      } else if (isHere || target) {
        const box = target ?? boxOf(from), name = `${target !== undefined} ${box.x} ${box.y}`, one = away.get(name) ?? { box, isBefore: target !== undefined, places: [] };
        if (isSeen(box)) away.set(name, { ...one, places: [...one.places, target ? from : areaOfCell(to)] });
      }
    }
    this.#name([...away.values()], drawn[0]!);
    for (const [i, { lines, heads, dots, frames }] of drawn.entries()) {
      const { line, head, frame } = this.#lines[i]!;
      setAttribute(line, 'd', lines.join(''));
      setAttribute(head, 'd', [...heads, ...dots].join(''));
      setAttribute(frame, 'd', [...frames].join(''));
    }
  }

  // In the part that scrolls, wherever that has been scrolled to, or in one that does not.
  #boxOf(range: CellRange): Box {
    const { view, view: { window, window: { panes, geometry, zoom } } } = this.#ui, seen = view.boxOf(range), whole = rangeRect(geometry, range), k = PIXELS_PER_POINT;
    if (seen && isOneCell(range)) return seen;
    const pane = panes.at(-1)!, [x, y] = toWindow(pane, zoom, whole.x, whole.y), width = whole.width * zoom * k, height = whole.height * zoom * k;
    if (seen && window.panes.length > 1) return seen;
    const near = (value: number): number => Math.max(-FAR, Math.min(FAR, value)), left = near(x * k), top = near(y * k);
    return { x: left, y: top, width: near(x * k + width) - left, height: near(y * k + height) - top };
  }

  // What is on another sheet is named beside the cell, and a press goes there.
  #name(all: readonly { readonly box: Box; readonly isBefore: boolean; readonly places: readonly Area[] }[], look: { readonly lines: string[]; readonly heads: string[]; readonly dots: Set<string> }): void {
    const { document: { sheets }, view: { size } } = this.#ui, named = JSON.stringify([all.map(({ isBefore, places }) => [isBefore, places]), sheets.map(({ name }) => name)]);
    if (named !== this.#named) {
      this.#named = named;
      this.#away.replaceChildren(...all.map(({ places }) => h('div', { class: 'to-away' }, ...places.slice(0, NAMED).map((place) => {
        const button = h('button', { type: 'button' }, areaName(areaOf(place, false, { sheet: sheets[place.sheet]!.name })));
        onPress(button, () => { this.#ui.goTo(place.sheet, [place]); });
        return button;
      }), places.length > NAMED && h('span', {}, `and ${(places.length - NAMED).toLocaleString()} more`))));
    }
    for (const [i, { box, isBefore }] of all.entries()) {
      const label = this.#away.children[i] as HTMLElement, { offsetWidth: width, offsetHeight: height } = label, left = this.#ui.view.window.cells.x * PIXELS_PER_POINT;
      const isLeft = box.x - BESIDE - width >= left && (isBefore || box.x + box.width + BESIDE + width > size.width), x = isLeft ? box.x - BESIDE - width : box.x + box.width + BESIDE, y = Math.max(2, Math.min(size.height - height - 2, box.y + (box.height - height) / 2));
      setStyle(label, { left: `${x}px`, top: `${y}px` });
      const beside: Point = [isLeft ? x + width : x, y + height / 2], edge: Point = [isLeft ? box.x : box.x + box.width, box.y + box.height / 2], [line, head] = isBefore ? arrow(beside, edge) : arrow(edge, beside);
      look.lines.push(line);
      look.heads.push(head);
    }
  }
}

// ---- lines ----

function layer(kind?: string) {
  const [frame, line, head] = ['frame', 'line', 'head'].map((name) => svg('path', { class: name })) as [SVGElement, SVGElement, SVGElement];
  return { frame, line, head, group: svg('g', kind ? { class: kind } : {}, frame, line, head) };
}

const cellOf = ({ row, column }: CellAddress): CellRange => ({ top: row, bottom: row, left: column, right: column });
const areaOfCell = (cell: CellAddress): Area => ({ sheet: cell.sheet, ...cellOf(cell) });

const tenth = (value: number): number => Math.round(value * 10) / 10;
const at = (...points: readonly Point[]): string => points.map(([x, y]) => `${tenth(x)} ${tenth(y)}`).join('L');

const pointIn = ({ x, y, width, height }: Box): Point => [x + Math.min(INSET, width / 2), y + height / 2];
const frameOf = ({ x, y, width, height }: Box): string => `M${at([x, y], [x + width, y], [x + width, y + height], [x, y + height])}Z`;
const dotAt = ([x, y]: Point): string => `M${at([x - DOT, y])}a${DOT} ${DOT} 0 1 0 ${2 * DOT} 0a${DOT} ${DOT} 0 1 0 ${-2 * DOT} 0Z`;

function arrow(from: Point, to: Point): readonly [line: string, head: string] {
  const [x, y] = to, length = Math.hypot(x - from[0], y - from[1]);
  if (length < 1) return ['', ''];
  const across = (x - from[0]) / length, down = (y - from[1]) / length, size = Math.min(HEAD, length), back: Point = [x - across * size, y - down * size], half = size * 0.45;
  return [`M${at(from, back)}`, `M${at(to, [back[0] - down * half, back[1] + across * half], [back[0] + down * half, back[1] - across * half])}Z`];
}
