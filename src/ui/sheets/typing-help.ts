// While a formula is written: the functions and names that begin with what stands before the caret, and what the function takes that it is in.
import type { Completion } from '../../sheets/formula/typing.ts';
import { callAt, completionsAt } from '../../sheets/formula/typing.ts';
import { argumentAt, functionInfo } from '../../sheets/formula/metadata/index.ts';
import { clamp, h, icon, onPress, setAttribute, setStyle } from '../kit/dom.ts';
import { names, table } from '../kit/icons/sheet.ts';
import { functions } from '../kit/icons/sheet.ts';
import type { SheetsUi } from './ui.ts';

// Whoever types `SU` means SUM more often than SUBSTITUTE.
const USUAL: ReadonlySet<string> = new Set(['SUM', 'AVERAGE', 'COUNT', 'COUNTA', 'COUNTIF', 'COUNTIFS', 'IF', 'IFERROR', 'MAX', 'MIN', 'ROUND', 'SUMIF', 'SUMIFS', 'VLOOKUP', 'XLOOKUP', 'INDEX', 'MATCH', 'TODAY', 'DATE', 'LEFT', 'RIGHT', 'MID', 'LEN', 'TEXT', 'AND', 'OR', 'FILTER', 'UNIQUE', 'SORT']);
const rank = ({ kind, text }: Completion): number => (kind !== 'function' ? 0 : USUAL.has(text) ? 1 : 2);
const MOST = 8, ICONS: Readonly<Record<Completion['kind'], string>> = { function: functions, name: names, table, column: table };

export class TypingHelp {
  readonly #ui: SheetsUi;
  readonly #element = h('div', { class: 'to-typing' });
  #items: readonly Completion[] = [];
  #place = { at: 0, end: 0 };
  #active = 0;
  #shown = '';
  #left = '';                              // the text for which somebody wants none

  constructor(ui: SheetsUi, signal: AbortSignal) {
    this.#ui = ui;
    this.#element.hidden = true;
    ui.shell.root.append(this.#element);
    ui.view.scroller.addEventListener('keydown', (event) => {
      if (this.#element.hidden || !this.#items.length || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') this.#mark((this.#active + (event.key === 'ArrowDown' ? 1 : this.#items.length - 1)) % this.#items.length);
      else if (event.key === 'Tab' && !event.shiftKey) this.#take(this.#active);
      else if (event.key === 'Escape') { this.#left = ui.input.editing?.text ?? ''; this.show(); }
      else return;
      event.preventDefault();
      event.stopPropagation();
    }, { signal, capture: true });
    ui.shell.root.addEventListener('focusin', () => { this.show(); }, { signal }); // not over a dialog
    signal.addEventListener('abort', () => { this.#element.remove(); });
  }

  show(anchor?: HTMLElement): void {
    const { input, document, options: { locale } } = this.#ui, isHere = input.field?.contains(globalThis.document.activeElement) ?? false, editing = isHere ? input.editing : undefined;
    if (anchor) this.#anchor = anchor;
    if (!input.editing) this.#left = '';
    const key = editing ? `${editing.from} ${editing.to} ${editing.problem?.message ?? ''} ${this.#left === editing.text} ${editing.text}` : '';
    if (key === this.#shown) { if (editing) this.#put(); return; }
    this.#shown = key;
    const { text = '', from = 0, to = 0, picked, problem } = editing ?? {}, isOn = /^[=+]/.test(text) && from === to && !picked && this.#left !== text;
    const isWithin = /[\p{L}\p{N}_.:$]/u.test(text[to] ?? ''), found = isOn && !isWithin ? completionsAt(text, to, { workbook: document }, input.sheet, locale) : undefined, call = isOn || picked ? callAt(text, to, locale) : undefined, info = call && functionInfo(call.name);
    // `C2` is a cell, and nobody who writes it wants DEC2BIN.
    const word = text.slice(found?.at ?? 0, found?.end ?? 0).toUpperCase(), isCell = /^[A-Z]{1,3}\d+$/.test(word);
    this.#items = found?.items.filter((item) => !isCell || item.text.toUpperCase().startsWith(word)).sort((a, b) => rank(a) - rank(b)).slice(0, MOST) ?? [];
    this.#place = { at: found?.at ?? 0, end: found?.end ?? 0 };
    this.#active = 0;
    this.#element.hidden = !this.#items.length && !info && !problem;
    if (this.#element.hidden) return;
    const now = info && call ? argumentAt(info, call.argument) : undefined;
    this.#element.replaceChildren(
      ...(problem ? [h('p', { role: 'alert' }, problem.message)] : []),
      ...(info && !this.#items.length ? [h('p', {}, h('code', {}, `${info.name}(`, ...info.args.flatMap(({ name, optional }, i) => [i ? ', ' : '', i === now ? h('b', {}, optional ? `[${name}]` : name) : optional ? `[${name}]` : name]), info.repeats ? ', …)' : ')')), h('p', { style: { padding: '0 8px 4px' } }, info.text)] : []),
      ...this.#items.map(({ kind, text: name }, i) => {
        const row = h('button', { class: 'to-item', type: 'button', role: 'option', tabindex: '-1' }, icon(ICONS[kind], 15), h('span', {}, name));
        onPress(row, () => { this.#take(i); this.#ui.focus(); });
        return row;
      }),
      ...(this.#items.length ? [h('p', {})] : []),
    );
    this.#mark(0);
    this.#put();
  }

  #anchor: HTMLElement | undefined;
  #put(): void {
    const { left, bottom, top } = (this.#anchor ?? this.#ui.view.seen).getBoundingClientRect(), { offsetWidth: width, offsetHeight: height } = this.#element, room = this.#ui.shell.root.getBoundingClientRect();
    const y = bottom + 6 + height < window.innerHeight ? bottom + 6 : top - height - 6;
    setStyle(this.#element, { left: `${clamp(left, 8, window.innerWidth - width - 8)}px`, top: `${Math.max(room.top, y)}px` });
  }

  #mark(at: number): void {
    this.#active = at;
    const rows = this.#element.querySelectorAll('.to-item'), item = this.#items[at];
    for (const [i, row] of rows.entries()) setAttribute(row, 'data-active', i === at);
    const said = this.#element.querySelector('p:last-child');
    if (item && said) said.textContent = item.kind === 'function' ? functionInfo(item.text)?.text ?? '' : '';
  }

  #take(at: number): void {
    const { input } = this.#ui, { editing } = input, item = this.#items[at];
    if (!editing || !item) return;
    const opens = item.kind === 'function' && editing.text[this.#place.end] !== '(' ? '(' : '', text = editing.text.slice(0, this.#place.at) + item.text + opens + editing.text.slice(this.#place.end), caret = this.#place.at + item.text.length + opens.length;
    input.write({ text, from: caret, to: caret });
  }
}
