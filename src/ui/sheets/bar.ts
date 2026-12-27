// The bar above the sheet: what is selected by its name, and what is in the active cell. The text there and in the cell is one: what is
// typed goes to the same field, and here it is only seen a second time, with room for all of it.
import { editableText } from '../../sheets/edit/enter.ts';
import { isText } from '../../sheets/input/index.ts';
import { cellName } from '../../sheets/refs.ts';
import { h, icon, onPress, setAttribute } from '../kit/dom.ts';
import { opens } from '../kit/flyout.ts';
import { down } from '../kit/icons/base.ts';
import { functions } from '../kit/icons/sheet.ts';
import { optionList } from '../kit/content.ts';
import { nameOf, namesToGoTo, placeNamed } from './names.ts';
import type { SheetsUi } from './ui.ts';
import { listenToPointer, Written } from './written.ts';

const PROBLEMS: Readonly<Record<string, string>> = { invalid: 'A name begins with a letter and has no spaces', place: 'Cells are called like that already', taken: 'There is something else with that name' };

export class CellBar {
  readonly #ui: SheetsUi;
  readonly #written = new Written();
  readonly #name = h('input', { type: 'text', 'aria-label': 'Name of the cells', autocomplete: 'off', spellcheck: 'false' });
  readonly element = h('div', { class: 'to-bar-text' }, this.#written.element);
  #shown: string | undefined;              // nothing while somebody writes

  constructor(ui: SheetsUi, signal: AbortSignal) {
    this.#ui = ui;
    const list = h('button', { class: 'to-b', type: 'button', 'aria-label': 'Go to a name', tabindex: '-1' }, icon(down, 12)), function_ = h('button', { class: 'to-b', type: 'button', 'aria-label': 'Functions', tabindex: '-1' }, icon(functions, 16));
    opens(ui.kit, list, (byKeys) => { this.#list(list, byKeys); });
    ui.kit.tip(function_, () => ({ label: 'Functions' }));
    onPress(function_, () => { ui.shell.act('functions'); });
    ui.view.bar.replaceChildren(h('div', { class: 'to-name' }, this.#name, list), ...(ui.isReadOnly ? [] : [function_]), this.element);
    this.#name.addEventListener('focus', () => { this.#name.select(); }, { signal });
    this.#name.addEventListener('mousedown', (event) => { // the first click takes all of it, and the next goes between its letters
      if (document.activeElement === this.#name) return;
      event.preventDefault();
      this.#name.focus();
    }, { signal });
    this.#name.addEventListener('blur', () => { this.#name.value = this.#named(); }, { signal });
    this.#name.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') this.#go(this.#name.value.trim());
      else if (event.key === 'Escape') ui.focus();
      else return;
      event.preventDefault();
    }, { signal });
    listenToPointer(this.#written, this.element, {
      text: () => this.#text, from: () => ui.input.editing?.from ?? 0,
      select: (from, to) => {
        if (ui.isReadOnly || !ui.hasCells) return;
        ui.input.write({ text: this.#text, from, to });
        ui.isInBar = ui.input.editing !== undefined;
        ui.focus();
        ui.view.later();
      },
    }, signal);
  }

  get #text(): string { return this.#ui.input.editing?.text ?? (this.#ui.hasCells ? editableText(this.#ui.document, this.#ui.cells, this.#ui.context) : ''); }

  #named(): string {
    const { document, cells, drawn, selection, selected: { ranges, active } } = this.#ui, [range] = ranges;
    if (drawn.length) return drawn.length === 1 ? drawn[0]!.name ?? '' : `${drawn.length} selected`;
    if (isText(selection)) return '';
    const name = nameOf(document, cells), rows = range ? range.bottom - range.top + 1 : 1, columns = range ? range.right - range.left + 1 : 1;
    const isWhole = rows > 1_000_000 || columns > 16_000;
    return name === cellName(active.row, active.column) && !isWhole && ranges.length === 1 && rows * columns > 1 && cells.ranges !== name && !this.#ui.sheet.merges?.includes(cells.ranges) ? `${rows} × ${columns}` : name;
  }

  show(): void {
    const { input, isInBar } = this.#ui, { editing } = input, text = this.#text, name = this.#named();
    if (document.activeElement !== this.#name && this.#name.value !== name) this.#name.value = name;
    if (!editing && text === this.#shown) return;
    this.#shown = editing ? undefined : text;
    this.#written.show({ text, from: editing?.from ?? 0, to: editing?.to ?? 0, places: editing ? input.places : [], hasCaret: isInBar });
    const { element } = this.#written;
    setAttribute(element, 'data-open', isInBar && element.scrollHeight > 30);
    if (isInBar) this.#written.caret?.scrollIntoView({ block: 'nearest' });
    else element.scrollTop = 0;
  }

  // To the cells of that name, or it is a new name for those that are selected.
  #go(text: string): void {
    const ui = this.#ui, place = placeNamed(ui.document, ui.index, text);
    if (!text) ui.focus();
    else if (place) ui.goTo(place.sheet, place.ranges);
    else if (!ui.isReadOnly) {
      void import('../../sheets/edit/names.ts').then(({ addName, nameProblem }) => {
        const problem = nameProblem(ui.document, text);
        if (problem) ui.kit.say(PROBLEMS[problem] ?? 'There are no such cells');
        else ui.do((document, selection) => addName(document, selection, { name: text }));
        ui.focus();
      });
    }
  }

  #list(anchor: HTMLElement, byKeys: boolean): void {
    const ui = this.#ui, all = namesToGoTo(ui.document, ui.index);
    const { element } = optionList(all.map(({ name }) => ({ value: name })), this.#name.value, (name) => {
      const place = all.find((one) => one.name === name)?.place;
      ui.kit.closeAll();
      if (place) ui.goTo(place.sheet, place.ranges);
    });
    ui.kit.open({ anchor, content: all.length ? element : h('div', { class: 'to-heading' }, 'No names yet'), role: 'listbox', label: 'Names', width: 200, byKeys });
  }
}
