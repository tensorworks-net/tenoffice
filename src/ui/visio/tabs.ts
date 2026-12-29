// The pages of the drawing, below: one is chosen, called something else with a double click, and put elsewhere by dragging. The rest is
// in the menu of the other button. As long as there is only one, only what it is called is seen.
import { addPage, deletePages, duplicatePage, movePage, renamePage } from '../../visio/edit/index.ts';
import type { VisioPage } from '../../visio/model.ts';
import type { Entries } from '../kit/control.ts';
import { h, icon, onPress, setAttribute, setStyle } from '../kit/dom.ts';
import { copy, edit, left, plus, right, trash } from '../kit/icons/base.ts';
import type { ChartUi } from './ui.ts';

export const nameOf = ({ name }: VisioPage, index: number): string => name || `Page-${index + 1}`;

export class PageTabs {
  readonly element = h('div', { class: 'to-pages' });
  readonly #ui: ChartUi;
  readonly #tabs = h('div', { class: 'to-tabs', role: 'tablist', 'aria-label': 'Pages' });
  readonly #bar: HTMLElement;
  #shown: { readonly pages: readonly VisioPage[]; readonly index: number } | undefined;
  #naming = false;

  constructor(ui: ChartUi, signal: AbortSignal) {
    this.#ui = ui;
    const add = h('button', { class: 'to-b to-add to-writes', type: 'button', 'aria-label': 'Add a page' }, icon(plus));
    ui.kit.tip(add, () => ({ label: 'Add a page' }));
    onPress(add, () => { this.add(); });
    this.element.append(this.#bar = h('div', { class: 'to-bar' }, this.#tabs, add));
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
    let index: number | undefined;
    ui.change((document, selection) => { const made = addPage(document, selection, { at: ui.index + 1 }); ({ index } = made); return made; });
    if (index !== undefined) ui.go(index);
    ui.focus();
  }

  show(): void {
    const { document: { pages }, index, isSketch, isReadOnly } = this.#ui, was = this.#shown;
    this.element.hidden = isSketch || (isReadOnly && pages.length < 2);
    if (this.#naming || (was?.pages === pages && was.index === index)) return;
    this.#shown = { pages, index };
    const isSame = was?.pages.length === pages.length && pages.every(({ id, name, background }, i) => id === was.pages[i]!.id && name === was.pages[i]!.name && background === was.pages[i]!.background);
    if (!isSame) this.#tabs.replaceChildren(...pages.map((page, i) => this.#tab(page, i)));
    for (const [i, tab] of [...this.#tabs.children].entries()) setAttribute(tab, 'aria-selected', String(i === index));
    setAttribute(this.#bar, 'data-single', pages.length === 1);
    if (!isSame || was?.index !== index) this.#tabs.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  #tab(page: VisioPage, index: number): HTMLElement {
    const ui = this.#ui, tab = h('button', { class: 'to-b to-tab', type: 'button', role: 'tab', 'data-behind': page.background }, nameOf(page, index));
    onPress(tab, ({ pointerType }: MouseEvent & { pointerType?: string }) => {
      if (pointerType === 'touch' && ui.index === index) this.#menu(tab, index);
      else ui.go(index);
    }, 'touch');
    tab.addEventListener('dblclick', () => { this.rename(index); });
    tab.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      ui.go(index);
      this.#menu(event, index);
    });
    this.#drag(tab, index);
    return tab;
  }

  #menu(at: MouseEvent | HTMLElement, index: number): void {
    if (this.#ui.isReadOnly) return;
    const { left: x, top: y } = at instanceof HTMLElement ? at.getBoundingClientRect() : { left: at.clientX, top: at.clientY };
    this.#ui.shell.openMenu({ clientX: x, clientY: y } as MouseEvent, this.entries(index));
  }

  // The same for the menu of the toolbar, for whoever has no other button.
  entries(index = this.#ui.index): Entries<ChartUi> {
    const ui = this.#ui, { pages } = ui.document, move = (to: number) => () => { ui.change((document, selection) => movePage(document, selection, index, to)); ui.go(to); };
    return [
      { label: 'Add a page', icon: plus, run: () => { this.add(); } },
      { label: 'Rename', icon: edit, run: () => { this.rename(index); } },
      { label: 'Duplicate', icon: copy, run: () => { ui.change((document, selection) => duplicatePage(document, selection, index)); ui.go(index + 1); } },
      { label: 'Delete', icon: trash, off: pages.length < 2, run: () => { ui.change((document, selection) => deletePages(document, selection, [index])); } }, '-',
      { label: 'Move left', icon: left, off: index < 1, run: move(index - 1) },
      { label: 'Move right', icon: right, off: index === pages.length - 1, run: move(index + 1) }, '-',
      'page-setup',
    ];
  }

  rename(index = this.#ui.index): void {
    const ui = this.#ui, tab = this.#tabs.children[index] as HTMLElement | undefined, page = ui.document.pages[index]!, name = nameOf(page, index);
    if (!tab || ui.isReadOnly || this.#naming) return;
    this.#naming = true;
    const field = h('input', { type: 'text', value: name, maxlength: 31, 'aria-label': 'Name of the page', style: { width: `${tab.clientWidth - 24}px` } });
    tab.replaceChildren(field);
    const finish = (isMeant: boolean): void => {
      if (!this.#naming) return;
      const to = field.value.trim(), isTaken = ui.document.pages.some((other, i) => i !== index && nameOf(other, i).toLowerCase() === to.toLowerCase());
      this.#naming = false;
      this.#shown = undefined;
      tab.replaceChildren(name);
      if (isMeant && isTaken) ui.kit.say('There is a page with that name');
      if (isMeant && to && to !== name && !isTaken) ui.change((document, selection) => renamePage(document, selection, index, to));
      this.show();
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

  // The tab goes along with the pointer, past the others, and where it is let go of is where the page belongs.
  #drag(tab: HTMLElement, index: number): void {
    tab.addEventListener('pointerdown', (down) => {
      if (down.button || down.pointerType === 'touch' || this.#naming || this.#ui.isReadOnly) return;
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
        const to = [...this.#tabs.children].indexOf(tab);
        this.#shown = undefined;
        if (to !== index) this.#ui.change((document, selection) => movePage(document, selection, index, to));
        this.#ui.go(to);
        this.show();
      };
      window.addEventListener('pointerup', end, { signal });
      window.addEventListener('pointercancel', end, { signal });
    });
  }
}
