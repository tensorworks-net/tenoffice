// The toolbars as they are seen. Each is made once, when it is first there, and from then on only told how things are: whether its
// controls are on, what they say. Where there is no room for all of them, some become a button each that the toolbar opens from.
import { type Content, contentOf, type Desk, lastColor, optionList, type OptionList, pickColor, run } from './content.ts';
import { type ColorControl, type Control, type Look, lookOf, type SelectControl } from './control.ts';
import { clamp, h, icon, newId, onPress, setAttribute, setStyle } from './dom.ts';
import { type Flyout, nextOf, opens } from './flyout.ts';
import { dots, down, plus } from './icons/base.ts';
import { keysText } from './keys.ts';
import type { Bar, Toolbars } from './toolbars.ts';

interface View {
  readonly element: HTMLElement;
  show(look: Look): void;
}

const GAP = 8;
const hasTip = (path: string | undefined) => path !== dots && path !== plus;

interface Shown {
  readonly bar: Bar;
  readonly element: HTMLElement;
  readonly views: readonly (readonly [Control<never>, View])[];
  width: number;
  folded?: { readonly element: HTMLElement; readonly button: HTMLElement } | undefined;
  isFolded: boolean;
}

export class Toolbar<A> {
  readonly element = h('div', { class: 'to-row', role: 'toolbar' });
  readonly #desk: Desk<A>;
  readonly #isThere: (when: string) => boolean;
  readonly #first: string | undefined;
  readonly #watch: ResizeObserver;
  readonly #shown = new Map<string, Shown>();
  readonly #folds: boolean;
  #bars: Toolbars = [];
  #there = '';
  #room = 0;

  // `first` is the menu before the customizable groups, always in reach.
  constructor(desk: Desk<A>, { label, isThere, first, folds = true }: { readonly label: string; readonly isThere: (when: string) => boolean; readonly first?: string; readonly folds?: boolean }) {
    this.#desk = desk;
    this.#isThere = isThere;
    this.#first = first;
    this.#folds = folds;
    setAttribute(this.element, 'aria-label', label);
    this.element.addEventListener('keydown', (event) => { this.#keys(event); });
    this.#watch = new ResizeObserver(() => { if (this.element.clientWidth !== this.#room) this.#fit(); });
    if (folds) this.#watch.observe(this.element);
  }

  set(bars: Toolbars): void {
    this.#desk.kit.closeAll();
    this.#bars = this.#first ? [{ id: '', label: '', items: [this.#first] }, ...bars] : bars;
    this.#shown.clear();
    this.element.replaceChildren();
    this.#there = '-';
    this.refresh();
  }

  // How things are now. It is asked once for a picture that is painted, after it.
  refresh(): void {
    const bars = this.#bars.filter(({ hidden, when, items }) => !hidden && items.length && (when === undefined || this.#isThere(when))), there = bars.map(({ id }) => id).join('\n');
    if (there !== this.#there) {
      this.#there = there;
      for (const shown of this.#shown.values()) shown.element.hidden = true;
      for (const bar of bars) {
        const shown = this.#shown.get(bar.id) ?? this.#make(bar);
        shown.element.hidden = false;
      }
      this.#look(bars);
      this.#fit();
    } else this.#look(bars);
  }

  #look(bars: Toolbars): void {
    for (const { id } of bars) {
      for (const [control, view] of this.#shown.get(id)!.views) view.show(lookOf(control as unknown as Control<A>, this.#desk.on));
    }
  }

  #make(bar: Bar): Shown {
    const views: [Control<never>, View][] = [], element = h('div', { class: 'to-bar', role: 'group', 'aria-label': bar.label || undefined, 'data-pinned': bar.id === '' });
    for (const id of bar.items) {
      const control = this.#desk.controls.get(id);
      if (!control) continue;
      const view = viewOf(this.#desk, control);
      views.push([control as unknown as Control<never>, view]);
      element.append(view.element);
    }
    const shown: Shown = { bar, element, views, width: 0, isFolded: false };
    this.#shown.set(bar.id, shown);
    const after = this.#bars.slice(this.#bars.indexOf(bar) + 1).map(({ id }) => this.#shown.get(id)).find((other) => other !== undefined);
    this.element.insertBefore(element, after ? after.folded?.element.isConnected ? after.folded.element : after.element : null);
    for (const [i, button] of [...element.querySelectorAll<HTMLElement>('button, input')].entries()) button.tabIndex = i || this.element.querySelector('[tabindex="0"]') ? -1 : 0;
    return shown;
  }

  // The toolbars keep their width whatever they say, so each has to be measured only once.
  #fit(): void {
    const all = [...this.#shown.values()].filter(({ element }) => !element.hidden), room = (this.#room = this.element.clientWidth);
    if (!room || !this.#folds) return;
    for (const shown of all) if (!shown.width) shown.width = shown.element.isConnected ? shown.element.offsetWidth : 0;
    const order = [...this.#bars.filter(({ when }) => when !== undefined), ...this.#bars.filter(({ when }) => when === undefined)].map(({ id }) => this.#shown.get(id)!).filter((shown) => all.includes(shown) && shown.bar.id !== '' && shown.views.length > 1);
    let width = all.reduce((sum, shown) => sum + shown.width + GAP, -GAP);
    const folded = new Set<Shown>(order.filter(({ bar }) => bar.folds));
    for (const { width: wide } of folded) width += FOLDED - wide;
    while (width > room && order.length) {
      const shown = order.pop()!;          // from the end, those that have just come last
      if (folded.has(shown)) continue;
      folded.add(shown);
      width += FOLDED - shown.width;
    }
    const between = all.length - 1;        // where even that is too wide they are closer to each other
    setStyle(this.element, { '--to-gap': width > room && between ? `${clamp(GAP - Math.ceil((width - room) / between), 2, GAP)}px` : undefined });
    for (const shown of this.#shown.values()) this.#fold(shown, folded.has(shown));
  }

  #fold(shown: Shown, isFolded: boolean): void {
    if (shown.folded) shown.folded.element.hidden = shown.element.hidden;
    if (shown.isFolded === isFolded) return;
    shown.isFolded = isFolded;
    this.#desk.kit.closeIn(this.element);  // a menu elsewhere may just have been opened for what is selected now
    if (!isFolded) {
      shown.folded?.element.replaceWith(shown.element);
      return;
    }
    shown.folded ??= this.#folded(shown);
    shown.folded.element.hidden = shown.element.hidden;
    shown.element.replaceWith(shown.folded.element);
  }

  #folded({ bar, element, views }: Shown): NonNullable<Shown['folded']> {
    const { kit, controls } = this.#desk, path = controls.get(bar.icon ?? '')?.icon ?? views.find(([{ icon }]) => icon)?.[0].icon ?? dots;
    const button = h('button', { class: 'to-b', type: 'button', 'aria-label': bar.label, tabindex: '-1' }, icon(path));
    if (hasTip(path)) kit.tip(button, () => ({ label: bar.label }));
    opens(kit, button, (byKeys) => { kit.open({ anchor: button, content: element, label: bar.label, byKeys }); });
    return { button, element: h('div', { class: 'to-bar' }, button) };
  }

  #keys(event: KeyboardEvent): void {
    if (event.key === 'Escape') this.#desk.kit.focus();
    if (!/^(ArrowLeft|ArrowRight|Home|End)$/.test(event.key) || (event.target instanceof HTMLInputElement && !event.target.readOnly)) return;
    const all = [...this.element.querySelectorAll<HTMLElement>(':is(button, input):not([disabled])')].filter((item) => item.offsetParent !== null), at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const next = event.key === 'Home' ? all[0] : event.key === 'End' ? all.at(-1) : nextOf(all, at, event.key);
    for (const item of all) item.tabIndex = item === next ? 0 : -1;
    next?.focus();
    event.preventDefault();
  }

  focus(): void {
    (this.element.querySelector<HTMLElement>('[tabindex="0"]:not([disabled])') ?? this.element.querySelector<HTMLElement>('button:not([disabled])'))?.focus();
  }

  stop(): void { this.#watch.disconnect(); }
}
const FOLDED = 38;

function viewOf<A>(desk: Desk<A>, control: Control<A>): View {
  switch (control.kind) {
    case 'select': return selectView(desk, control);
    case 'color': return colorView(desk, control);
    default: return buttonView(desk, control);
  }
}

// Opens what the control has. While that is loaded nothing is seen, and another press takes it back.
function openFrom<A>(desk: Desk<A>, anchor: HTMLElement, control: Control<A>, byKeys: boolean): void {
  const show = (content: Content | undefined): void => {
    if (content && anchor.isConnected) desk.kit.open({ anchor, content: content.node, role: content.role, label: control.label, byKeys, ...(content.width && { width: content.width }) });
  };
  const loading = contentOf(desk, control);
  desk.kit.track(loading);
  loading.then(show, (error: unknown) => { desk.kit.say(error instanceof Error ? error.message : String(error), 'error'); });
}

const tipOf = <A>({ label, keys }: Control<A>) => () => ({ label, ...(keys && { keys: keysText(keys) }) });

function buttonView<A>(desk: Desk<A>, control: Exclude<Control<A>, SelectControl<A> | ColorControl<A>>): View {
  const { kit } = desk, isPlain = control.kind === undefined || control.kind === 'button', isText = 'text' in control && control.text, isValue = isText && !isPlain;
  const words = isText || !control.icon ? h('span', {}, control.label) : undefined;
  if (words && isPlain && control.minTextWidth) setStyle(words, { 'min-width': `${control.minTextWidth}ch`, 'text-align': 'start' });
  let drawn = control.icon;
  const button = h('button', { class: 'to-b', type: 'button', 'aria-label': words ? undefined : control.label }, !isText && drawn ? icon(drawn) : undefined, words);
  if (!words || control.keys || isValue) {
    const tip = tipOf(control);
    kit.tip(button, () => words || hasTip(drawn) ? tip() : undefined);
  }
  if (isValue) button.classList.add('to-value');
  if (isPlain) onPress(button, () => { kit.closeAll(); run(desk, () => control.run(desk.on, button), control.picks); }, control.picks && 'touch');
  else opens(kit, button, (byKeys) => { openFrom(desk, button, control, byKeys); });
  const more = isPlain && control.more !== undefined ? desk.controls.get(control.more) : undefined;
  return {
    element: more ? h('div', { class: 'to-pair' }, button, chevron(desk, more)) : button,
    show({ off = false, on, value, icon: other = control.icon, tint, gone = false }) {
      button.hidden = gone;
      setAttribute(button, 'disabled', off);
      button.classList.toggle('to-color', tint !== undefined);
      setStyle(button, { '--color': tint });
      if (on !== undefined) setAttribute(button, 'aria-pressed', String(on));
      if (words && value !== undefined && words.textContent !== value) {
        words.textContent = value;
        if (isValue) setAttribute(button, 'aria-label', `${control.label}, ${value}`);
      }
      if (!isText && other && other !== drawn) button.querySelector('svg')?.replaceWith(icon((drawn = other)));
    },
  };
}

function chevron<A>(desk: Desk<A>, control: Control<A>): HTMLElement {
  const button = h('button', { class: 'to-b to-chevron', type: 'button', 'aria-label': control.label }, icon(down, 12));
  desk.kit.tip(button, tipOf(control));
  opens(desk.kit, button, (byKeys) => { openFrom(desk, button, control, byKeys); });
  return button;
}

// The button gives the color that was taken last, the arrow beside it has the others.
function colorView<A>(desk: Desk<A>, control: ColorControl<A>): View {
  const button = h('button', { class: 'to-b to-color', type: 'button', 'aria-label': control.label }, icon(control.icon ?? dots)), arrow = chevron(desk, { ...control, label: `${control.label}: choose` });
  if (hasTip(control.icon ?? dots)) desk.kit.tip(button, tipOf(control));
  const colorNow = (): ReturnType<typeof lastColor> => { const last = lastColor(desk, control); return last === undefined ? control.first : last; };
  onPress(button, () => {
    const color = colorNow();
    if (color === undefined) openFrom(desk, arrow, control, false);
    else pickColor(desk, control, color);
  });
  return {
    element: h('div', { class: 'to-pair' }, button, arrow),
    show({ off = false }) {
      setAttribute(button, 'disabled', off);
      setAttribute(arrow, 'disabled', off);
      const color = colorNow();
      setStyle(button, { '--color': color ? control.palette(desk.on).css(color) : undefined });
    },
  };
}

// A value to choose from a list, or, if it takes others, to write. The list is under it while it has the focus.
function selectView<A>(desk: Desk<A>, control: SelectControl<A>): View {
  const { kit, on } = desk, { label, width } = control;
  const field = h('input', { type: 'text', role: 'combobox', 'aria-label': label, 'aria-expanded': 'false', autocomplete: 'off', spellcheck: 'false', readonly: !control.type });
  const element = h('div', { class: 'to-select', style: { width: `${width}px` } }, field, icon(down, 12));
  let value = '', list: OptionList | undefined, flyout: Flyout | undefined, isTyped = false;
  kit.tip(element, tipOf(control));
  element.addEventListener('pointerenter', () => { control.ready?.(on); });

  const finish = (act?: () => unknown): void => {
    flyout?.close();
    field.value = value;
    kit.focus();
    if (act) run(desk, act);
  };
  const open = async (): Promise<void> => {
    if (flyout) return;
    const options = await control.options(on);
    if (flyout || document.activeElement !== field) return;
    list = optionList(options, lookOf(control, on).value, (picked) => { finish(() => control.pick(on, picked)); });
    list.element.id = newId();
    flyout = kit.open({ anchor: element, content: list.element, role: 'listbox', label, width: control.listWidth ?? Math.max(width, 120), keepsFocus: true, closed: () => {
      flyout = list = undefined;
      element.removeAttribute('data-open');
      element.removeAttribute('aria-expanded');
      setAttribute(field, 'aria-expanded', 'false');
      field.value = value;
    } });
    setAttribute(element, 'data-open', true);
    setAttribute(field, 'aria-expanded', 'true');
  };
  element.addEventListener('pointerdown', (event) => {
    if (event.button || element.hasAttribute('data-off')) return;
    event.preventDefault();
    if (flyout) return finish();
    field.readOnly = !control.type || event.pointerType === 'touch'; // whose keyboard would cover the list
    field.focus();
    field.select();
    isTyped = false;
    void open();
  });
  element.addEventListener('mousedown', (event) => { event.preventDefault(); });
  field.addEventListener('input', () => {
    isTyped = true;
    if (flyout) list?.filter(field.value);
    else void open().then(() => { list?.filter(field.value); });
  });
  field.addEventListener('blur', () => { field.value = value; });
  field.addEventListener('keydown', (event) => {
    const { key } = event;
    if (key === 'Enter') {
      const text = field.value.trim(), active = list?.active, isBegun = active && (active.label ?? active.value).toLowerCase().startsWith(text.toLowerCase());
      if (!flyout && !isTyped) void open();
      else if (isTyped && control.type && text && !isBegun) finish(() => control.type!(on, text));
      else if (isTyped && control.type && text && control.exact) finish(() => control.type!(on, text));
      else finish(active && (() => control.pick(on, active.value)));
    } else if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (flyout) list?.move(key === 'ArrowDown' ? 1 : -1);
      else void open();
    } else if (key === 'Escape' && !flyout) finish();
    else {
      if (key === 'Tab') flyout?.close();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  });
  return {
    element,
    show({ off = false, value: next = '' }) {
      setAttribute(element, 'data-off', off);
      setAttribute(field, 'disabled', off);
      if (next === value) return;
      value = next;
      if (document.activeElement !== field) field.value = value;
    },
  };
}
