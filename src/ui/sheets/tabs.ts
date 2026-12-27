// The sheets of the workbook, below: one is chosen, called something else with a double click, and put elsewhere by dragging. The rest is
// in the menu of the other button.
import { addSheet, deleteSheets, duplicateSheet, moveSheet, renameSheet, setTabColor, sheetNameProblem, showSheets } from '../../sheets/edit/sheets.ts';
import type { Sheet } from '../../sheets/model.ts';
import { swatches } from '../kit/content.ts';
import type { Entries } from '../kit/control.ts';
import { h, icon, onPress, setAttribute, setStyle } from '../kit/dom.ts';
import { copy, edit, eye, eyeOff, left, plus, right, trash } from '../kit/icons/base.ts';
import { fill } from '../kit/icons/table.ts';
import type { SheetsUi } from './ui.ts';

const PROBLEMS = { empty: 'A sheet has to have a name', long: 'A name can have 31 letters', character: 'A name cannot have any of \\ / ? * [ ] :', taken: 'There is a sheet with that name' } as const;

const isVisible = ({ state = 'visible' }: Sheet): boolean => state === 'visible';

export class SheetTabs {
  readonly #ui: SheetsUi;
  readonly #tabs = h('div', { class: 'to-tabs', role: 'tablist', 'aria-label': 'Sheets' });
  #shown: { readonly sheets: readonly Sheet[]; readonly index: number } | undefined;
  #naming = false;

  constructor(ui: SheetsUi, signal: AbortSignal) {
    this.#ui = ui;
    const add = h('button', { class: 'to-b to-add', type: 'button', 'aria-label': 'Add a sheet' }, icon(plus));
    ui.kit.tip(add, () => ({ label: 'Add a sheet' }));
    onPress(add, () => { this.add(); });
    ui.view.below.prepend(this.#tabs, ...(ui.isReadOnly ? [] : [add]));
    this.#tabs.addEventListener('wheel', (event) => { if (!event.deltaX) this.#tabs.scrollLeft += event.deltaY; }, { signal, passive: true });
    this.#tabs.addEventListener('keydown', (event) => {
      const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0, all = [...this.#tabs.children] as HTMLElement[], at = all.indexOf(event.target as HTMLElement);
      if (!by || at < 0) return;
      event.preventDefault();
      all[at + by]?.focus();
    }, { signal });
  }

  add(): void {
    const ui = this.#ui;
    ui.do((document, selection) => addSheet(document, selection, { at: ui.index + 1 }));
    ui.focus();
  }

  show(): void {
    const { document: { sheets }, index } = this.#ui, was = this.#shown;
    if (this.#naming || (was?.sheets === sheets && was.index === index)) return;
    this.#shown = { sheets, index };
    const isSame = was?.sheets.length === sheets.length && sheets.every((sheet, i) => sheet.name === was.sheets[i]!.name && sheet.state === was.sheets[i]!.state && sheet.tabColor === was.sheets[i]!.tabColor && sheet.id === was.sheets[i]!.id);
    if (!isSame) this.#tabs.replaceChildren(...sheets.flatMap((sheet, i) => (isVisible(sheet) ? [this.#tab(sheet, i)] : [])));
    for (const tab of this.#tabs.children) setAttribute(tab, 'aria-selected', String(Number((tab as HTMLElement).dataset['index']) === index));
    if (!isSame || was?.index !== index) this.#tabs.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  #tab({ name, tabColor }: Sheet, index: number): HTMLElement {
    const ui = this.#ui, color = tabColor && !('auto' in tabColor) ? ui.palette.css(tabColor) : undefined;
    const tab = h('button', { class: 'to-b to-tab', type: 'button', role: 'tab', 'data-index': index, 'data-color': color !== undefined, ...(color && { style: { '--color': color } }) }, name);
    onPress(tab, ({ pointerType }: MouseEvent & { pointerType?: string }) => {
      if (pointerType === 'touch' && ui.index === index) this.#menu(tab, index);
      else ui.show(index);
    }, 'touch');
    tab.addEventListener('dblclick', () => { this.rename(index); });
    tab.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      ui.show(index);
      this.#menu(event, index);
    });
    if (!ui.isReadOnly) this.#drag(tab, index);
    return tab;
  }

  #menu(at: MouseEvent | HTMLElement, index: number): void {
    if (this.#ui.isReadOnly) return;
    const { left: x, top: y } = at instanceof HTMLElement ? at.getBoundingClientRect() : { left: at.clientX, top: at.clientY };
    this.#ui.shell.openMenu({ clientX: x, clientY: y } as MouseEvent, this.entries(index));
  }

  // The same for the menu of the toolbar, for whoever has no other button.
  entries(index = this.#ui.index): Entries<SheetsUi> {
    const ui = this.#ui, { sheets } = ui.document, hidden = sheets.flatMap(({ state, name }, i) => (state === 'hidden' ? [{ name, i }] : [])), seen = sheets.flatMap((sheet, i) => (isVisible(sheet) ? [i] : [])), at = seen.indexOf(index);
    const move = (to: number | undefined) => () => { if (to !== undefined) ui.do((document, selection) => moveSheet(document, selection, to, index)); };
    return [
      { label: 'Add a sheet', icon: plus, run: () => { this.add(); } },
      { label: 'Rename', icon: edit, run: () => { this.rename(index); } },
      { label: 'Duplicate', icon: copy, run: () => { ui.do((document, selection) => duplicateSheet(document, selection, { index })); } },
      { label: 'Delete', icon: trash, off: seen.length < 2, run: () => { ui.do((document, selection) => deleteSheets(document, selection, [index])); } }, '-',
      {
        label: 'Color', icon: fill, menu: () => [
          { label: 'No color', run: () => { ui.do((document, selection) => setTabColor(document, selection, null, [index])); } },
          { node: () => swatches(ui.palette, undefined, (color) => { ui.kit.closeAll(true); ui.do((document, selection) => setTabColor(document, selection, color, [index])); }) },
        ],
      },
      { label: 'Move left', icon: left, off: at < 1, run: move(seen[at - 1]) },
      { label: 'Move right', icon: right, off: at === seen.length - 1, run: move((seen[at + 1] ?? index) + 1) }, '-',
      { label: 'Hide', icon: eyeOff, off: seen.length < 2, run: () => { ui.do((document, selection) => showSheets(document, selection, [index], false)); } },
      hidden.length > 0 && { label: 'Show', icon: eye, menu: hidden.map(({ name, i }) => ({ label: name, run: () => { ui.do((document, selection) => showSheets(document, selection, [i], true)); ui.show(i); } })) },
    ];
  }

  rename(index = this.#ui.index): void {
    const ui = this.#ui, tab = this.#tabs.querySelector<HTMLElement>(`[data-index="${index}"]`), { name } = ui.document.sheets[index]!;
    if (!tab || ui.isReadOnly || this.#naming) return;
    this.#naming = true;
    const field = h('input', { type: 'text', value: name, maxlength: 31, 'aria-label': 'Name of the sheet', style: { width: `${tab.clientWidth - 28}px` } });
    tab.replaceChildren(field);
    const finish = (isMeant: boolean): void => {
      if (!this.#naming) return;
      const to = field.value.trim(), problem = isMeant && to !== name ? sheetNameProblem(ui.document, to, index) : undefined;
      if (problem) ui.kit.say(PROBLEMS[problem]);
      this.#naming = false;
      this.#shown = undefined;
      tab.replaceChildren(name);
      if (isMeant && !problem && to !== name) ui.do((document, selection) => renameSheet(document, selection, to, index));
      ui.view.later();
      ui.focus();
    };
    for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick'] as const) field.addEventListener(type, (event) => { event.stopPropagation(); });
    field.addEventListener('blur', () => { finish(true); });
    field.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') finish(true);
      else if (event.key === 'Escape') finish(false);
    });
    field.focus();
    field.select();
  }

  // The tab goes along with the pointer, past the others, and where it is let go of is where the sheet belongs.
  #drag(tab: HTMLElement, index: number): void {
    tab.addEventListener('pointerdown', (down) => {
      if (down.button || down.pointerType === 'touch' || this.#naming) return;
      let start = down.clientX, isMoving = false;
      const ending = new AbortController(), { signal } = ending;
      window.addEventListener('pointermove', (event) => {
        if (!isMoving && Math.abs(event.clientX - start) < 6) return;
        isMoving = true;
        setAttribute(tab, 'data-moving', true);
        const middle = (other: Element): number => { const { left: from, width } = other.getBoundingClientRect(); return from + width / 2; }, before = tab.previousElementSibling, after = tab.nextElementSibling, from = tab.offsetLeft;
        if (before && event.clientX < middle(before)) before.before(tab);
        else if (after && event.clientX > middle(after)) after.after(tab);
        start += tab.offsetLeft - from;
        setStyle(tab, { translate: `${event.clientX - start}px` });
      }, { signal });
      const end = (): void => {
        ending.abort();
        if (!isMoving) return;
        setAttribute(tab, 'data-moving', undefined);
        setStyle(tab, { translate: undefined });
        const order = [...this.#tabs.children].map((one) => Number((one as HTMLElement).dataset['index'])), at = order.indexOf(index), next = order[at + 1], last = order[at - 1];
        const to = next ?? (last ?? index) + 1; // it says before which one, as they are now
        this.#shown = undefined;
        if (last !== undefined || next !== undefined) this.#ui.do((document, selection) => moveSheet(document, selection, to, index));
        this.#ui.view.later();
      };
      window.addEventListener('pointerup', end, { signal });
      window.addEventListener('pointercancel', end, { signal });
    });
  }
}
