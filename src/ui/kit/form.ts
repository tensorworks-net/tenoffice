// Forms from data: what is asked for, and what it is now. It gives back what was filled in, or nothing if it was closed. Lengths are
// asked for in inches or centimeters, whichever people use where the language is spoken, and are points on both sides.
import type { Color } from '../../core/color.ts';
import type { Palette } from './colors.ts';
import { swatches } from './content.ts';
import { h, onPress, setAttribute, setStyle } from './dom.ts';
import { type Kit, opens } from './flyout.ts';
import { close as closeIcon } from './icons/base.ts';
import { icon } from './dom.ts';

interface Asked { readonly label: string; readonly half?: true }
export type FormField =
  | Asked & { readonly kind: 'text'; readonly value?: string; readonly long?: true | number; readonly hint?: string } // `long`: several lines, or so many
  | Asked & { readonly kind: 'number'; readonly value?: number | undefined; readonly unit?: 'length' | 'pt' | '%' | '°'; readonly min?: number; readonly max?: number; readonly step?: number; readonly optional?: true }
  | Asked & { readonly kind: 'choice'; readonly value?: string; readonly options: readonly (readonly [value: string, label: string])[] }
  | Asked & { readonly kind: 'check'; readonly value?: boolean }
  | Asked & { readonly kind: 'date'; readonly value?: string }
  | Asked & { readonly kind: 'password'; readonly value?: undefined }
  | Asked & { readonly kind: 'color'; readonly value?: Color | null; readonly palette: Palette; readonly none: string };
export type Fields = Readonly<Record<string, FormField>>;

type ValueOf<F extends FormField> = F extends { kind: 'number' } ? number | undefined : F extends { kind: 'check' } ? boolean : F extends { kind: 'color' } ? Color | null : string;
export type Values<F extends Fields> = { readonly [K in keyof F]: ValueOf<F[K]> };

const INCHES = /^(en-(US|LR|CA|PH)|es-(US|PR|MX)|my)$/;
export const lengthUnit = (language = globalThis.navigator?.language ?? 'en-US'): { readonly name: string; readonly points: number } =>
  (INCHES.test(language) ? { name: 'in', points: 72 } : { name: 'cm', points: 72 / 2.54 });

const rounded = (value: number): number => Math.round(value * 100) / 100;

export interface FormOptions<F extends Fields> {
  readonly fields: F;
  readonly done?: string;                  // what the button says
  readonly check?: (values: Values<F>) => string | undefined; // what is wrong with it, if anything
  readonly changed?: (values: Values<F>) => void;
  readonly more?: Node;
}

export function formOf<const F extends Fields>(kit: Kit, { fields, done = 'Apply', check, changed, more }: FormOptions<F>, finish: (values: Values<F>) => void): HTMLElement {
  const readers: [string, () => unknown][] = [], unit = lengthUnit();
  const parts = Object.entries(fields).map(([name, field]) => {
    const [element, read] = fieldOf(kit, field, unit, () => { changed?.(values()); });
    readers.push([name, read]);
    if (field.half) setAttribute(element, 'data-half', true);
    return element;
  });
  const values = (): Values<F> => Object.fromEntries(readers.map(([name, read]) => [name, read()])) as Values<F>;
  const saying = h('div', { class: 'to-saying', role: 'alert' });
  saying.hidden = true;
  // Not a form to the browser, which submits none in a frame that may not (`sandbox`), and does not even say so to us.
  const button = h('button', { class: 'to-do to-primary', type: 'button' }, done);
  const form = h('div', { class: 'to-form', role: 'form' }, ...parts, more, saying, h('div', { class: 'to-actions' }, button));
  const enter = (): void => {
    const given = values(), wrong = form.querySelector('[aria-invalid=true]') ? 'One of the values cannot be used' : check?.(given);
    saying.hidden = wrong === undefined;
    if (wrong === undefined) finish(given);
    else saying.textContent = wrong;
  };
  button.addEventListener('click', enter);
  form.addEventListener('keydown', (event) => { // Enter does it from any field of one line, but not while it ends a word of Chinese or Japanese
    if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    enter();
  });
  return form;
}

function fieldOf(kit: Kit, field: FormField, unit: ReturnType<typeof lengthUnit>, changed: () => void): [HTMLElement, () => unknown] {
  const { label } = field;
  if (field.kind === 'check') {
    const box = h('input', { type: 'checkbox', onchange: changed });
    box.checked = field.value ?? false;
    return [h('label', { class: 'to-tick' }, box, label), () => box.checked];
  }
  if (field.kind === 'choice') {
    const select = h('select', { class: 'to-field', onchange: changed }, ...field.options.map(([value, name]) => h('option', { value, selected: value === field.value }, name)));
    return [h('label', {}, label, select), () => select.value];
  }
  if (field.kind === 'color') {
    let color = field.value ?? null;
    const button = h('button', { class: 'to-field', type: 'button', style: { 'text-align': 'left' } });
    const show = (): void => {
      button.textContent = color ? '\u00a0' : field.none;
      setStyle(button, { background: color ? field.palette.css(color) : undefined });
    };
    const pick = (to: Color | null): void => {
      color = to;
      kit.closeAt(button);
      show();
      changed();
      button.focus();
    };
    show();
    opens(kit, button, (byKeys) => {
      const none = h('button', { class: 'to-item', type: 'button' }, h('span', {}, field.none));
      onPress(none, () => { pick(null); });
      kit.open({ anchor: button, label, byKeys, content: h('div', {}, none, swatches(field.palette, color ? field.palette.css(color) : undefined, pick)) });
    });
    return [h('label', {}, label, button), () => color];
  }
  if (field.kind === 'number') {
    const { value, min = -Infinity, max = Infinity, optional } = field, isLength = field.unit === 'length', per = isLength ? unit.points : 1, shownUnit = isLength ? unit.name : field.unit;
    const step = field.step ?? (isLength ? 0.1 : 1);
    const input = h('input', { class: 'to-field', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: value === undefined ? '' : rounded(value / per) });
    const read = (): number | undefined => {
      const text = input.value.trim().replace(',', '.');
      if (!text) return undefined;
      const number = Number.parseFloat(text) * (/\bcm\b/.test(text) ? 72 / 2.54 / (isLength ? 1 : per) : /\bmm\b/.test(text) ? 7.2 / 2.54 : /(\bin\b|")/.test(text) && isLength ? 72 : /\bpt\b/.test(text) ? 1 : per);
      return Number.isFinite(number) ? number : NaN;
    };
    const test = (): void => {
      const number = read();
      setAttribute(input, 'aria-invalid', number === undefined ? (optional ? undefined : 'true') : number >= min - 0.01 && number <= max + 0.01 ? undefined : 'true');
    };
    input.addEventListener('input', () => { test(); changed(); });
    input.addEventListener('keydown', (event) => { // as with a number field, but one that takes units and commas
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      const next = Math.min(max, Math.max(min, (read() || 0) + (event.key === 'ArrowUp' ? step : -step) * per));
      input.value = `${rounded(next / per)}`;
      test();
      changed();
      event.preventDefault();
      event.stopPropagation();
    });
    // What was not touched is as exact as it was before.
    const before = input.value;
    return [h('label', {}, shownUnit ? `${label} (${shownUnit})` : label, input), () => (input.value === before ? value : read())];
  }
  if (field.kind === 'text' && field.long) {
    const area = h('textarea', { class: 'to-field', placeholder: field.hint, oninput: changed, ...(typeof field.long === 'number' && { rows: String(field.long) }) });
    area.value = field.value ?? '';
    return [h('label', {}, label, area), () => area.value];
  }
  const input = h('input', { class: 'to-field', type: field.kind, autocomplete: 'off', placeholder: field.kind === 'text' ? field.hint : undefined, value: field.value, oninput: changed });
  return [h('label', {}, label, input), () => input.value];
}

export interface Dialog {
  readonly element: HTMLDialogElement;
  close(): void;
}

// Over everything, and the rest waits for it.
export function openDialog(kit: Kit, title: string, content: Node, { width, closed }: { readonly width?: number; readonly closed?: () => void } = {}): Dialog {
  kit.closeAll();
  const leave = h('button', { class: 'to-do', type: 'button', 'aria-label': 'Close', style: { padding: '0 7px', background: 'none' } }, icon(closeIcon));
  const element = h('dialog', { class: 'to-dialog', 'aria-label': title, ...(width && { style: { '--width': `${width}px` } }) }, h('header', {}, title, leave), content);
  const close = (): void => { if (element.open) element.close(); };
  onPress(leave, close);
  element.addEventListener('keydown', (event) => { event.stopPropagation(); });
  element.addEventListener('pointerdown', (event) => { // outside of it
    const { left, right, top, bottom } = element.getBoundingClientRect(), { clientX: x, clientY: y } = event;
    if (event.target === element && (x < left || x > right || y < top || y > bottom)) close();
  });
  element.addEventListener('close', () => {
    kit.closeIn(element);
    element.remove();
    closed?.();
    kit.focus();
  });
  kit.root.append(element);
  element.showModal();
  const first = content instanceof HTMLElement ? content.querySelector<HTMLElement>('input:not([type=checkbox]), select, textarea') : undefined;
  first?.focus();
  if (first instanceof HTMLInputElement && first.type === 'text') first.select();
  return { element, close };
}

// Asks, and waits for the answer.
export const ask = <const F extends Fields>(kit: Kit, title: string, options: FormOptions<F> & { readonly width?: number }): Promise<Values<F> | undefined> =>
  new Promise((resolve) => {
    let given: Values<F> | undefined;
    const form = formOf(kit, options, (values) => {
      given = values;
      dialog.close();
    });
    const dialog = openDialog(kit, title, form, { ...(options.width && { width: options.width }), closed: () => { resolve(given); } });
  });
