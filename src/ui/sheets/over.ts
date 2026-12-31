// What the writing puts on the sheet: what is selected, the cell that is written in, the caret in a shape.
import { cssFamilies } from '../../core/fonts/css.ts';
import { cellRange } from '../../sheets/edit/selection.ts';
import { formatAt } from '../../sheets/format.ts';
import { areCells, sheetOf } from '../../sheets/input/index.ts';
import { mergeAt } from '../../sheets/layout/merges.ts';
import type { SheetWindow } from '../../sheets/layout/panes.ts';
import { parseCell, parseRanges, type Place } from '../../sheets/refs.ts';
import { h, setAttribute, setStyle, svg, whenIdle } from '../kit/dom.ts';
import type { CellBar } from './bar.ts';
import type { SheetTabs } from './tabs.ts';
import type { TypingHelp } from './typing-help.ts';
import type { SheetsUi } from './ui.ts';
import type { SheetOver } from './view.ts';
import { listenToPointer, Written } from './written.ts';

const SIDES = { top: 'flex-start', center: 'center', bottom: 'flex-end', justify: 'flex-start', distributed: 'flex-start' } as const;

export class Over implements SheetOver {
  readonly #ui: SheetsUi;
  readonly #bar: CellBar;
  readonly #tabs: SheetTabs;
  readonly #written = new Written();
  readonly #cell = h('div', { class: 'to-cell' }, this.#written.element);
  readonly #caret = svg('svg', { class: 'to-caret-line' });
  #help: TypingHelp | undefined;
  #index: number | undefined;
  #isIdle = false;

  constructor(ui: SheetsUi, bar: CellBar, tabs: SheetTabs, signal: AbortSignal) {
    this.#ui = ui;
    this.#bar = bar;
    this.#tabs = tabs;
    this.#cell.hidden = true;
    ui.view.seen.append(this.#cell);
    listenToPointer(this.#written, this.#cell, {
      text: () => ui.input.editing?.text ?? '', from: () => ui.input.editing?.from ?? 0,
      select: (from, to) => {
        ui.isInBar = false;
        ui.input.write({ text: ui.input.editing?.text ?? '', from, to });
        ui.focus();
      },
    }, signal);
    // They need words that nobody waits for: of what functions do, and what somebody has said of a cell.
    whenIdle(() => {
      this.#isIdle = true;
      this.#assist(signal);
      void import('./hover.ts').then(({ hovering }) => { ui.hover = hovering(ui); });
    });
    this.#signal = signal;
  }

  readonly #signal: AbortSignal;
  #isAssisting = false;
  #assist(signal = this.#signal): void {
    const ui = this.#ui;
    if (ui.isReadOnly || this.#isAssisting || !this.#isIdle) return;
    this.#isAssisting = true;
    void import('./typing-help.ts').then(({ TypingHelp: Help }) => { if (signal.aborted) return; this.#help = new Help(ui, signal); ui.view.later(); });
  }

  look(): ReturnType<SheetOver['look']> {
    const { input, isReadOnly, foundHere } = this.#ui, { selection } = this.#ui.shown, cells = areCells(selection) && sheetOf(selection) === input.sheet ? selection : undefined, active = cells && parseCell(cells.active);
    return { over: this.#ui.isReadOnly && !cells ? [] : input.marks(), ...(foundHere.length && { found: foundHere }), hasHandle: !isReadOnly, ...(cells && active && { selection: parseRanges(cells.ranges), active, ...(input.editing && { editing: active }) }) };
  }

  // Once for every time somebody has gone somewhere: when others change something, or the wheel is turned, the sheet stays where it is.
  // And who comes back to a sheet finds it as it was left.
  goal(): Place | undefined {
    const ui = this.#ui, { goal, isGoing } = ui, isOther = this.#index !== undefined && this.#index !== ui.index;
    this.#index = ui.index;
    ui.goal = undefined;
    ui.isGoing = false;
    return isOther && !isGoing ? undefined : goal;
  }

  focus(): void { this.#ui.focus(); }

  painted(window: SheetWindow): void {
    const { input, view, isReadOnly } = this.#ui, caret = isReadOnly ? undefined : input.caret, { scale: k } = view;
    if (caret) {
      const [[x1, y1], [x2, y2]] = [caret.from, caret.to].map(([x, y]) => [x * k, y * k]) as [[number, number], [number, number]];
      this.#caret.replaceChildren(svg('line', { x1, y1, x2, y2 }));
      this.#caret.remove();                // so that it is seen while one types
      view.seen.append(this.#caret);
      const [x, y] = view.inAll(x1, y1);
      input.place(x, y, Math.max(1, y2 - y1), { top: 24, bottom: 24 });
    } else {
      this.#caret.remove();
      const cell = input.cell ?? this.#ui.selected.active, { x, y, height } = view.placeOf(cell);
      input.place(x, y, height, { top: 0, right: 0, bottom: 0, left: 0 });
    }
    this.#write(window);
    this.#bar.show();
    this.#tabs.show();
    this.#assist();
    this.#help?.show(this.#ui.isInBar ? this.#bar.element : this.#cell);
    this.#ui.fit();
    this.#ui.painted();
  }

  // A cell that is written in is not in the workbook yet, so it is over the sheet, in its own letters. It takes as much room as it needs.
  #write(window: SheetWindow): void {
    const { input, view, document, isInBar, palette } = this.#ui, { editing } = input, { selection } = input.shown, cell = this.#cell;
    const active = editing && areCells(selection) && sheetOf(selection) === input.sheet ? parseCell(selection.active) : undefined;
    const box = active && view.boxOf(mergeAt(document.sheets[input.sheet]!, active.row, active.column) ?? cellRange(active));
    cell.hidden = !box;
    if (!box || !active || !editing) return;
    const { font = {}, fill, align } = formatAt(document, document.sheets[input.sheet]!, active.row, active.column), { width } = view.seen.getBoundingClientRect(), size = (font.size ?? 11) * window.zoom * view.scale;
    const face = { family: font.font?.latin ?? 'Calibri', size: 11, ...(font.bold && { bold: true }), ...(font.italic && { italic: true }) }, { fonts } = view.environment, isFormula = editing.text.startsWith('='), side = isFormula ? 'left' : align?.horizontal === 'center' ? 'center' : align?.horizontal === 'right' ? 'right' : 'left';
    const room = side === 'right' ? box.x + box.width : side === 'center' ? 2 * Math.min(box.x + box.width / 2, width - box.x - box.width / 2) : width - box.x;
    fonts.width(editing.text, face);       // so that its letters are loaded after this, if they are not there: the sheet does not have them yet
    setStyle(cell, {
      left: side === 'left' ? `${box.x}px` : side === 'center' ? `${box.x + box.width / 2}px` : undefined, right: side === 'right' ? `${width - box.x - box.width}px` : undefined, translate: side === 'center' ? '-50%' : undefined,
      top: `${box.y}px`, 'min-width': `${box.width}px`, 'min-height': `${box.height}px`, 'max-width': `${Math.max(box.width, align?.wrap ? box.width : room - 4)}px`, 'text-align': side,
      padding: `0 ${2 * window.zoom + 1}px`, 'justify-content': SIDES[align?.vertical ?? 'bottom'], 'font-family': cssFamilies(editing.text, face, fonts), 'font-size': `${size}px`, 'line-height': '1.22',
      'font-weight': font.bold ? '700' : '400', 'font-style': font.italic ? 'italic' : 'normal', color: font.color && !('auto' in font.color) ? palette.css(font.color) : undefined,
      background: fill?.type === 'pattern' && fill.pattern === 'solid' && fill.color && !('auto' in fill.color) ? palette.css(fill.color) : undefined,
    });
    setAttribute(cell, 'data-wrong', editing.problem !== undefined);
    this.#written.show({ text: editing.text, from: editing.from, to: editing.to, places: input.places, hasCaret: !isInBar });
  }
}
