// What the interfaces of all three applications have around the document: toolbars above it, a corner at the bottom, room for something
// at its sides, keys, and how all of that is kept as somebody likes it.
import { type Desk, menuOf, run } from './content.ts';
import { type Control, type Controls, controlsOf, type Entries } from './control.ts';
import { h, icon, onPress, setAttribute, setStyle } from './dom.ts';
import { Kit } from './flyout.ts';
import { controlFor } from './keys.ts';
import { close, customize as customizeIcon, dots, search as searchIcon } from './icons/base.ts';
import { addStyles } from './styles.ts';
import { Toolbar } from './toolbar.ts';
import { mended, rowsOf, type Toolbars } from './toolbars.ts';
import type { ZoomState } from './zoom.ts';
import type { Change } from '../../core/edit/change.ts';
import type { Editor } from '../../core/edit/editor.ts';
import type { WebFonts } from '../../core/fonts/web.ts';

export interface ShellOptions<A> {
  readonly theme?: 'light' | 'dark' | 'auto'; // the interface, not the document. Without it `auto`: as the computer is
  readonly toolbars?: Toolbars | undefined; // as `onToolbars` gave them, or others from the start
  readonly onToolbars?: (toolbars: Toolbars) => void; // somebody changed them: to be kept
  readonly controls?: readonly Control<A>[]; // more of them, or others in place of those with the same id
  readonly menu?: Entries<A>;              // more for the menu at the end of the toolbar: what the application around it can do
  readonly customizable?: boolean;         // false: the toolbars stay as they are
  readonly zoom?: number;                  // 1 for 100%. Without it as large as there is room for, up to that
  readonly onZoom?: (zoom: ZoomState) => void; // how large it is seen, to begin with and whenever that changes, or what it could be
  readonly hasZoom?: false;                // the toolbars have no button for it: the application around it has one, for `onZoom` and `zoom` of the interface
}

// The document in another format, for whoever is to have it.
export interface OfficeFile {
  readonly name: string;                   // 'Report.pdf'
  readonly type: string;
  readonly data: Uint8Array<ArrayBuffer>;
  readonly made?: 'compared' | 'letters';  // out of the document. Default: it is the document itself. The name says so too
}

export interface FileOptions {
  readonly fileName?: string;              // of what is downloaded and printed, without its ending. Default: the title that the document has
  readonly onFile?: (file: OfficeFile) => void; // takes what somebody wants to have in another format. Without it the browser downloads it
  readonly onPrint?: (file: OfficeFile) => void; // prints a PDF. Without it the browser's dialog is opened, which not every frame may do
}

// What is asked of whoever opens a document, whatever kind it is.
export interface OfficeOptions<A> extends ShellOptions<A>, FileOptions {
  readonly client?: number;                // the client of a session to resume after merging its changes
  readonly changes?: Iterable<Change>;    // history on the given original, merged before the first layout
  readonly fonts?: WebFonts | Promise<WebFonts>; // `webFonts`. Without it those of the computer
  readonly fontNames?: readonly string[];  // to choose from
  readonly author?: string;                // for comments and tracked changes
  readonly readOnly?: boolean;             // to begin with: `isReadOnly` of the interface says how it is, and may be set
  readonly onChange?: () => void;          // the document was changed, by whoever
  readonly onLink?: (url: string) => void; // opens what a link leads to. Without it that is a new window, which not every page may open
}

// Start on the original so that later changes still have their anchors. An
// existing history is applied before choosing the first page, cells or fonts.
export function editorWith<D, S>(make: (document: D, options: { client?: number }) => Editor<D, S>, document: D, { client, changes }: Pick<OfficeOptions<unknown>, 'client' | 'changes'>): Editor<D, S> {
  const editor = make(document, client === undefined ? {} : { client });
  if (changes && editor.merge(changes).length) throw new Error('Invalid document history.');
  return editor;
}

export interface ShellParts<A> {
  readonly standard: Toolbars;
  readonly controls: readonly Control<A>[];
  readonly menu: Entries<A> | (() => Entries<A>);
  readonly isThere: (when: string) => boolean;
  readonly focus: () => void;
  readonly label: string;
}

type MakeSide = (refreshed: (show: () => void) => void) => { readonly element: HTMLElement; readonly stop?: () => void };
interface Side { readonly element: HTMLElement; readonly title: string; readonly make: MakeSide; readonly at: 'left' | 'right'; readonly stop: (() => void) | undefined }

const PATIENCE = 500;                      // milliseconds
const EDGE = 8, ROW = 38;                  // pixels: `to-top` in styles.ts
const isZoom = (id: string): boolean => /^zoom(-|$)/.test(id);

export class Shell<A> implements Desk<A> {
  readonly root: HTMLElement;
  readonly main = h('div', { class: 'to-main' });
  readonly foot = h('div', { class: 'to-foot' });
  readonly kit: Kit;
  readonly on: A;
  readonly #top = h('div', { class: 'to-top' });
  readonly #options: ShellOptions<A>;
  readonly #ending = new AbortController();
  #parts: ShellParts<A> | undefined;
  #controls: Controls<A> = new Map();
  #offered: Controls<A> = this.#controls;  // those that a toolbar may have
  #standard: Toolbars = [];
  #bars: Toolbars = [];
  #rows: Toolbar<A>[] = [];
  #frame = 0;
  #isSeen = false;
  #isReadOnly = false;
  readonly #sides = new Map<string, Side>();

  // `standard`: the toolbars there are going to be, if nobody has arranged others.
  constructor(host: HTMLElement, on: A, options: OfficeOptions<A>, standard: Toolbars) {
    this.on = on;
    this.#options = options;
    this.root = h('div', { class: 'to-office', 'data-idle': true, 'data-read-only': options.readOnly, style: { visibility: 'hidden' } }, this.#top, this.main);
    this.main.append(this.foot);
    this.#isReadOnly = options.readOnly ?? false;
    this.#reserve(rowsOf(mended(options.toolbars, standard, () => true)));
    this.kit = new Kit(this.root, () => { this.#parts?.focus(); });
    host.append(this.root);
    addStyles(this.root);
    this.#showTheme();
  }

  // What is opened is seen once, and as it stays: with its tools, in its fonts, with all that is in the document. What takes longer than
  // anybody wants to look at nothing comes later, and has its room until then: nothing moves when it does.
  async appear(...parts: readonly Promise<unknown>[]): Promise<void> {
    const own = this.root.ownerDocument.fonts?.load(`13px ${getComputedStyle(this.root).fontFamily}`);
    await Promise.race([Promise.allSettled([...parts, own]), new Promise((done) => { setTimeout(done, PATIENCE); })]);
    if (this.#isSeen) return;
    this.#isSeen = true;
    setStyle(this.root, { visibility: undefined });
  }

  // As high as the buttons are going to be.
  #reserve(rows: readonly number[]): void {
    const { length } = rows.filter((row) => row >= 0);
    this.#top.style.minHeight = `${2 * EDGE + length * ROW + (length - 1) * EDGE}px`;
  }

  // Nothing is changed as long as it is: the toolbars are away, and all else that is `to-writes`.
  get isReadOnly(): boolean { return this.#isReadOnly; }
  set isReadOnly(isReadOnly: boolean) {
    if (isReadOnly === this.#isReadOnly) return;
    this.#isReadOnly = isReadOnly;
    this.kit.closeAll();
    setAttribute(this.root, 'data-read-only', isReadOnly);
    if (!this.#parts) return;
    this.#build();
    for (const [name, { title, make, at }] of [...this.#sides]) { // what they offer is another now
      this.closeSide(name);
      this.side(name, title, make, at);
    }
  }

  get controls(): Controls<A> { return this.#controls; }
  get toolbars(): Toolbars { return this.#bars; }
  get signal(): AbortSignal { return this.#ending.signal; }

  // The tools come after the document is seen.
  equip(parts: ShellParts<A>): void {
    const { toolbars, controls = [], menu = [], customizable = true, hasZoom = true } = this.#options;
    this.#parts = parts;
    const own: Control<A>[] = [
      { id: 'more', label: 'More', icon: dots, kind: 'menu', entries: () => ['search-commands', '-', ...menu, ...(menu.length ? ['-'] : []), ...(typeof parts.menu === 'function' ? parts.menu() : parts.menu), ...(customizable ? ['-', 'customize'] : [])] },
      { id: 'search-commands', label: 'Search commands', icon: searchIcon, group: 'View', kind: 'panel', width: 320, keys: 'Mod+/', panel: async () => (await import('./search.ts')).searchPanel(this, ({ id }) => id === 'more' || id === 'search-commands') },
      { id: 'customize', label: 'Customize toolbars', icon: customizeIcon, group: 'View', words: 'buttons edit', run: () => this.customize() },
    ];
    this.#controls = controlsOf(parts.controls, own, controls);
    this.#offered = hasZoom ? this.#controls : new Map([...this.#controls].filter(([id]) => !isZoom(id)));
    this.#standard = parts.standard.filter(({ items }) => items.some((id) => this.#offered.has(id)));
    this.#bars = mended(toolbars, this.#standard, (id) => this.#offered.has(id));
    this.#build();
    this.root.addEventListener('keydown', (event) => { this.#key(event); }, { signal: this.signal });
    this.root.addEventListener('focusin', () => { this.#idle(); }, { signal: this.signal });
    this.root.addEventListener('focusout', () => { this.#idle(); }, { signal: this.signal });
  }

  #build(): void {
    const { isThere, label } = this.#parts!, all = rowsOf(this.#bars), numbers = this.#isReadOnly ? all.filter((number) => number < 0) : all;
    this.#reserve(all);
    for (const row of this.#rows) row.stop();
    this.#top.replaceChildren();
    this.#rows = numbers.map((number) => {
      const row = new Toolbar<A>(this, { label: number < 0 ? 'Status' : label, isThere: (when) => (when === 'reading' ? this.#isReadOnly : isThere(when)), folds: number >= 0, ...(number === 0 && { first: 'more' }) });
      if (number < 0) this.foot.replaceChildren(row.element);
      else this.#top.append(row.element);
      row.set(this.#bars.filter((bar) => (bar.row ?? 0) === number));
      return row;
    });
  }

  setToolbars(bars: Toolbars): void {
    this.#bars = bars;
    this.#build();
    this.#options.onToolbars?.(bars);
  }

  async customize(): Promise<void> {
    const { customize } = await import('./customize.ts');
    customize(this.kit, this.#offered, { bars: () => this.#bars, standard: this.#standard, change: (bars) => { this.setToolbars(bars); } });
  }

  // The toolbars are to say how things are. That is done once for a frame, after the document was painted.
  done = (): void => {
    if (this.#frame || !this.#parts) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = requestAnimationFrame(() => {
        this.#frame = 0;
        for (const row of this.#rows) row.refresh();
        for (const { element } of this.#sides.values()) element.dispatchEvent(new Event('to-refresh'));
      });
    });
  };

  run(act: () => unknown): void { run(this, act); }
  // The menu of what was clicked with the other button, or held with a finger.
  openMenu({ clientX, clientY }: MouseEvent, entries: Entries<A>): void {
    this.kit.open({ anchor: { x: clientX, y: clientY }, content: menuOf(this, entries), role: 'menu', label: 'Menu' });
  }

  // Something beside the document: comments, chapters. With the same name again it is closed.
  side(name: string, title: string, make: MakeSide, at: 'left' | 'right' = 'right'): void {
    if (this.closeSide(name)) return;
    for (const [other, { element }] of this.#sides) if ((element.dataset['at'] ?? 'right') === at) this.closeSide(other);
    const element = h('section', { class: 'to-side', 'data-at': at, 'aria-label': title }), leave = h('button', { class: 'to-b', type: 'button', 'aria-label': `Close ${title.toLowerCase()}` }, icon(close));
    onPress(leave, () => { this.closeSide(name); this.kit.focus(); });
    const made = make((show) => { element.addEventListener('to-refresh', show); });
    element.append(h('header', {}, title, leave), made.element);
    this.#sides.set(name, { element, title, make, at, stop: made.stop });
    this.main.append(element);
    this.done();
  }
  closeSide(name: string): boolean {
    const side = this.#sides.get(name);
    side?.stop?.();
    side?.element.remove();
    this.#sides.delete(name);
    this.done();
    return side !== undefined;
  }
  hasSide(name: string): boolean { return this.#sides.has(name); }

  set theme(theme: ShellOptions<A>['theme']) { this.#showTheme(theme); }
  #showTheme(theme = this.#options.theme ?? 'auto'): void {
    this.#themes?.abort();
    this.#themes = new AbortController();
    if (theme !== 'auto') { setAttribute(this.root, 'data-theme', theme); return; }
    const dark = matchMedia('(prefers-color-scheme: dark)'), show = (): void => { setAttribute(this.root, 'data-theme', dark.matches ? 'dark' : 'light'); };
    dark.addEventListener('change', show, { signal: this.#themes.signal });
    show();
  }
  #themes: AbortController | undefined;

  #idle(): void { setAttribute(this.root, 'data-idle', !this.main.contains(document.activeElement) || this.foot.contains(document.activeElement)); }

  #key(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    if (event.key === 'F10' && event.altKey) {
      event.preventDefault();
      this.#rows.find(({ element }) => this.#top.contains(element))?.focus();
      return;
    }
    const control = controlFor(this.#controls, event);
    if (!control) return;
    event.preventDefault();
    this.act(control.id);
  }

  // Does what a control does, wherever that is. What opens something opens it from its button, or else from the middle.
  act(id: string): void {
    const control = this.#controls.get(id);
    if (!control || control.look?.(this.on).off) return;
    if (control.kind === undefined || control.kind === 'button') { run(this, () => control.run(this.on, this.root), control.picks); return; }
    this.kit.track(import('./content.ts').then(async ({ contentOf }) => {
      const made = await contentOf(this, control), { left, width, top } = this.main.getBoundingClientRect();
      if (made) this.kit.open({ anchor: { x: left + (width - (made.width ?? 240)) / 2, y: top + 8 }, content: made.node, role: made.role, label: control.label, byKeys: true, ...(made.width && { width: made.width }) });
    }));
  }

  stop(): void {
    cancelAnimationFrame(this.#frame);
    this.#ending.abort();
    this.#themes?.abort();
    for (const { stop } of this.#sides.values()) stop?.();
    for (const row of this.#rows) row.stop();
    this.kit.stop();
    this.root.remove();
  }
}
