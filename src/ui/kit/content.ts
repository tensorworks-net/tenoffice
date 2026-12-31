// What opens from a control, be it a button of a toolbar or a row of a menu: the menu, the list, the palette, or whatever it makes.
import type { Color } from '../../core/color.ts';
import { type DrawnNames, NAME_SIZE } from '../../core/fonts/pack.ts';
import { colorFrom, type Swatch } from './colors.ts';
import { type ColorControl, type Control, type Controls, type Entries, type Entry, type Item, lookOf, type Option, type SelectControl } from './control.ts';
import { h, icon, onPress, setAttribute, setStyle, svg } from './dom.ts';
import type { Kit } from './flyout.ts';
import { check, right } from './icons/base.ts';
import { keysText } from './keys.ts';

// What the controls of one application have in common.
export interface Desk<A> {
  readonly kit: Kit;
  readonly on: A;
  readonly controls: Controls<A>;
  done(): void;                            // after something was done: the toolbars are to say how things are now
}

export interface Content {
  readonly node: Node;
  readonly role: 'menu' | 'listbox' | 'dialog';
  readonly width?: number | undefined;
}

export const hasContent = <A>({ kind }: Control<A>): boolean => kind !== undefined && kind !== 'button';

export async function contentOf<A>(desk: Desk<A>, control: Control<A>): Promise<Content | undefined> {
  const { on, kit } = desk, close = (): void => { kit.closeAll(true); };
  switch (control.kind) {
    case 'menu': return { node: menuOf(desk, await control.entries(on)), role: 'menu', width: undefined };
    case 'panel': return { node: await control.panel(on, close), role: 'dialog', width: control.width };
    case 'select': {
      const options = await control.options(on), list = optionList(options, lookOf(control, on).value, (value) => { close(); run(desk, () => control.pick(on, value)); });
      return { node: options.length > 14 || control.type ? searched(desk, control, list) : list.element, role: 'listbox', width: control.listWidth ?? Math.max(180, control.width) };
    }
    case 'color': return { node: colorPanel(desk, control), role: 'dialog', width: undefined };
    default: return undefined;
  }
}

// Whatever fails is said, and does not take the interface with it.
export function run<A>(desk: Desk<A>, act: () => unknown, picks = false): void {
  const failed = (error: unknown): void => { desk.kit.say(error instanceof Error ? error.message : String(error), 'error'); };
  try {
    const result = act();
    desk.kit.track(result, picks);
    if (result instanceof Promise) result.then(() => { desk.done(); }, failed);
  } catch (error) { failed(error); }
  desk.done();
}

export function menuOf<A>(desk: Desk<A>, entries: Entries<A>): HTMLElement {
  const menu = h('div', {});
  for (const entry of entries) {
    if (!entry) continue;
    const row = rowOf(desk, entry);
    if (row) menu.append(row);
  }
  // Room for icons only where there are any.
  if (!menu.querySelector('.to-item > svg:first-child')) menu.classList.add('to-plain');
  return menu;
}

function rowOf<A>(desk: Desk<A>, entry: Entry<A>): Node | undefined {
  if (entry === '-') return h('div', { class: 'to-line', role: 'separator' });
  if (typeof entry !== 'string') return 'heading' in entry ? h('div', { class: 'to-heading' }, entry.heading) : 'node' in entry ? entry.node() : itemRow(desk, entry);
  const control = desk.controls.get(entry);
  if (!control) return undefined;
  const { off, on, icon: other, gone } = lookOf(control, desk.on), { label, keys, one } = control, shown = other ?? control.icon, isTold = on !== undefined && !('opens' in control && control.opens);
  if (gone) return undefined;
  const item: Item<A> = { label, ...(shown && { icon: shown }), ...(keys && { note: keysText(keys) }), ...(off && { off }), ...(isTold && { on }), ...(one && { one }) };
  if (!hasContent(control)) return itemRow(desk, { ...item, run: (ui, anchor) => (control as Extract<Control<A>, { run: unknown }>).run(ui, anchor), ...('picks' in control && control.picks && { picks: true }) });
  return opening(desk, item, () => contentOf(desk, control));
}

function itemRow<A>(desk: Desk<A>, item: Item<A>): HTMLElement {
  const { menu, run: act } = item;
  if (menu) return opening(desk, item, async () => ({ node: menuOf(desk, typeof menu === 'function' ? await menu() : menu), role: 'menu' }));
  const row = rowElement(item);
  row.addEventListener('pointerenter', ({ pointerType }) => { if (pointerType === 'mouse') closeBeside(desk, row); });
  onPress(row, () => {
    const from = desk.kit;
    from.closeAll(true);
    run(desk, () => act?.(desk.on, row), item.picks);
  }, 'touch');
  return row;
}

function rowElement<A>({ label, icon: path, note, off, on, one }: Item<A>, more?: Node): HTMLElement {
  const isTold = on !== undefined;
  return h('button', { class: 'to-item', type: 'button', role: !isTold ? 'menuitem' : one ? 'menuitemradio' : 'menuitemcheckbox', 'aria-checked': isTold ? String(on) : undefined, disabled: off },
    path ? icon(path) : h('i', {}), h('span', {}, label), note && h('kbd', {}, note), isTold && !one && h('i', { class: 'to-box' }, icon(check, 16)), more);
}

// A row with something of its own beside it, for which having the pointer over it will do.
function opening<A>(desk: Desk<A>, item: Item<A>, content: () => Promise<Content | undefined>): HTMLElement {
  const arrow = icon(right, 16), row = rowElement(item, item.note ? undefined : arrow), { kit } = desk;
  setAttribute(arrow, 'class', 'to-way');
  setAttribute(row, 'aria-haspopup', 'true');
  let wanted = 0;
  const open = async (byKeys: boolean, isOver = false): Promise<void> => {
    if (kit.isOpenAt(row)) return;
    const now = ++wanted, made = await content();
    if (made && now === wanted && row.isConnected) kit.open({ anchor: row, content: made.node, role: made.role, label: item.label, side: true, isOver, byKeys, ...(made.width && { width: made.width }) });
  };
  row.addEventListener('pointerenter', ({ pointerType }) => { if (pointerType === 'mouse' && !item.off) kit.track(open(false, true)); });
  row.addEventListener('pointerleave', () => { wanted++; });
  onPress(row, ({ type, detail }) => { kit.track(open(type === 'click' && !detail)); }, 'touch'); // what a finger has opened would be under it, and take the rest of its press
  return row;
}
// The pointer has gone on to another row than that which something is open beside.
function closeBeside<A>({ kit }: Desk<A>, row: HTMLElement): void {
  const open = row.parentElement?.querySelector<HTMLElement>('[aria-expanded=true]');
  if (open) kit.closeAt(open);
}

// As large as the text beside it, and on the same line: 14 pixels in a row of 24, of which 8 are below the line.
function drawnName([width, path]: DrawnNames[string]): SVGElement {
  const scale = 14 / NAME_SIZE, wide = width + 2 / scale;
  const name = svg('svg', { viewBox: `0 ${-16 / scale} ${wide} ${24 / scale}`, width: Math.round(wide * scale * 100) / 100, height: 24, fill: 'currentColor', 'aria-hidden': 'true' }, svg('path', { d: path }));
  setStyle(name, { display: 'inline', 'vertical-align': '-8px' }); // whatever the page around it says of pictures
  return name;
}

export interface OptionList {
  readonly element: HTMLElement;
  filter(text: string): void;
  move(by: -1 | 1): void;
  readonly active: Option | undefined;
}

export function optionList(options: readonly Option[], current: string | undefined, pick: (value: string) => void): OptionList {
  const element = h('div', { class: 'to-list' });
  let under: string | undefined, active = options.findIndex(({ value }) => value === current), typed = '';
  const rows = options.map((option) => {
    const { value, label = value, style, note, drawn } = option;
    if (option.under !== under && option.under !== undefined) element.append(h('div', { class: 'to-heading' }, option.under));
    ({ under } = option);
    const row = h('button', { class: 'to-item', type: 'button', role: 'option', 'aria-selected': String(value === current), 'aria-label': drawn && label, tabindex: '0' },
      drawn ? h('span', {}, drawnName(drawn.shape), label.slice(drawn.name.length)) : h('span', { ...(style && { style }) }, label), note !== undefined && h('kbd', {}, note));
    onPress(row, () => { pick(value); }, 'touch');
    element.append(row);
    return row;
  });
  const show = (at: number): void => {
    if (active >= 0) setAttribute(rows[active]!, 'data-active', undefined);
    active = at;
    if (at >= 0) {
      setAttribute(rows[at]!, 'data-active', true);
      rows[at]!.scrollIntoView({ block: 'nearest' });
    }
  };
  requestAnimationFrame(() => { rows[active]?.scrollIntoView({ block: 'center' }); });
  return {
    element,
    filter(text) {
      typed = text.trim().toLowerCase();
      let first = -1;
      for (const [i, { value, label = value }] of options.entries()) {
        const fits = label.toLowerCase().includes(typed);
        rows[i]!.hidden = !fits;
        if (typed && fits && (first < 0 || (label.toLowerCase().startsWith(typed) && !options[first]!.label?.toLowerCase().startsWith(typed) && !options[first]!.value.toLowerCase().startsWith(typed)))) first = i;
      }
      for (const heading of element.querySelectorAll<HTMLElement>('.to-heading')) heading.hidden = typed !== '';
      show(first);
    },
    move(by) {
      for (let at = active + by; at >= 0 && at < rows.length; at += by) if (!rows[at]!.hidden) return show(at);
    },
    get active() { return active < 0 || rows[active]!.hidden ? undefined : options[active]; },
  };
}

function searched<A>(desk: Desk<A>, control: SelectControl<A>, list: OptionList): Node {
  const field = h('input', { class: 'to-field', type: 'text', 'aria-label': control.label, placeholder: control.label, 'data-first': true, autocomplete: 'off', spellcheck: 'false' });
  field.addEventListener('input', () => { list.filter(field.value); });
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      const { active } = list, text = field.value.trim();
      desk.kit.closeAll(true);
      run(desk, () => (active && !(control.type && !active.value.toLowerCase().startsWith(text.toLowerCase())) ? control.pick(desk.on, active.value) : text && control.type?.(desk.on, text)));
      event.preventDefault();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      list.move(event.key === 'ArrowDown' ? 1 : -1);
      event.preventDefault();
      event.stopPropagation();
    }
  });
  const all = h('div', {}, field, list.element);
  field.style.marginBottom = '6px';
  return all;
}

const RECENT = 'colors';

export const lastColor = <A>({ kit }: Desk<A>, { id }: ColorControl<A>): Color | null | undefined => kit.recent.get(id)?.[0] as Color | null | undefined;

export function pickColor<A>(desk: Desk<A>, control: ColorControl<A>, color: Color | null): void {
  const { recent } = desk.kit;
  recent.set(control.id, [color]);
  if (color && 'rgb' in color) recent.set(RECENT, [color, ...(recent.get(RECENT) as Color[] | undefined ?? []).filter((other) => !('rgb' in other) || other.rgb !== color.rgb)].slice(0, 10));
  run(desk, () => control.pick(desk.on, color));
}

function colorPanel<A>(desk: Desk<A>, control: ColorControl<A>): Node {
  const palette = control.palette(desk.on), current = lookOf(control, desk.on).value;
  const pick = (color: Color | null): void => {
    desk.kit.closeAll(true);
    pickColor(desk, control, color);
  };
  return h('div', {},
    control.none !== undefined && (() => {
      const row = h('button', { class: 'to-item', type: 'button' }, h('span', {}, control.none));
      onPress(row, () => { pick(null); });
      return row;
    })(),
    swatches(palette, current, (color) => { pick(color); }, (desk.kit.recent.get(RECENT) ?? []) as Color[]));
}

// The palette by itself, for a form as well.
export function swatches(palette: { readonly theme: readonly (readonly Swatch[])[]; readonly standard: readonly Swatch[]; css(color: Color): string }, current: string | undefined, pick: (color: Color) => void, recent: readonly Color[] = []): Node {
  const swatch = ({ label, css, color }: Swatch): HTMLElement => {
    const button = h('button', { class: 'to-swatch', type: 'button', 'aria-label': label, title: label, 'aria-checked': css === current ? 'true' : undefined, role: 'menuitemradio', style: { '--color': css } });
    onPress(button, () => { pick(color); }, 'touch');
    return button;
  };
  const grid = (all: readonly Swatch[]): HTMLElement => h('div', { class: 'to-swatches' }, ...all.map(swatch));
  const field = h('input', { class: 'to-field', type: 'text', 'aria-label': 'Color as six digits', placeholder: '1F2A3D', maxlength: 7, spellcheck: 'false' });
  const any = h('input', { class: 'to-field', type: 'color', 'aria-label': 'Any color', style: { width: '44px', flex: 'none' }, value: current?.startsWith('#') ? current : '#1f2a3d' });
  const take = (text: string): void => {
    const color = colorFrom(text);
    if (color) pick(color);
    else setAttribute(field, 'aria-invalid', 'true');
  };
  any.addEventListener('change', () => { take(any.value); });
  field.addEventListener('keydown', (event) => { if (event.key === 'Enter') take(field.value); });
  return h('div', {},
    ...(palette.theme[0] ? [h('div', { class: 'to-heading' }, 'Theme'), grid(palette.theme[0]), grid(palette.theme.slice(1).flat())] : []),
    h('div', { class: 'to-heading' }, 'Standard'), grid(palette.standard),
    ...(recent.length ? [h('div', { class: 'to-heading' }, 'Recent'), grid(recent.map((color) => ({ color, css: palette.css(color), label: 'rgb' in color ? `#${color.rgb}` : 'Color' })))] : []),
    h('div', { style: { display: 'flex', gap: '6px', padding: '4px 6px 2px' } }, any, field));
}
