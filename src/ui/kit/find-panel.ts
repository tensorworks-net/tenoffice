// The small window in which one looks for something and puts something else in its place.
import { h, icon, onPress, setAttribute } from './dom.ts';
import { close, down, up } from './icons/base.ts';

export interface Found { readonly at: number; readonly of: number }
export interface FindOptions { readonly matchCase?: boolean; readonly wholeWords?: boolean; readonly regex?: boolean; readonly anyWord?: boolean }
// How it is opened: with something to look for, `anyWord` of it if that is so, until something else is typed; `isQuiet`: the keyboard stays where it is.
export interface Asked { readonly text?: string; readonly anyWord?: boolean; readonly isReplacing?: boolean; readonly isQuiet?: boolean }
export interface FindActions {
  find(text: string, options: FindOptions): Found | Promise<Found>;
  step(direction: -1 | 1): Found | Promise<Found>;
  replace(text: string): Found | Promise<Found>;
  replaceAll(text: string): Found | Promise<Found>;
  close(): void;
}
export interface Finder {
  readonly element: HTMLElement;
  show(asked: Asked): void;
}

export function findPanel(actions: FindActions): Finder {
  const button = (label: string, content: Node | string, act: () => void): HTMLButtonElement => {
    const one = h('button', { class: typeof content === 'string' ? 'to-do' : 'to-tile', type: 'button', 'aria-label': label, title: typeof content === 'string' ? undefined : label, style: typeof content === 'string' ? {} : { 'min-width': '30px', 'min-height': '32px', padding: '0' } }, content);
    onPress(one, act);
    return one;
  };
  const field = h('input', { class: 'to-field', type: 'text', placeholder: 'Find', 'aria-label': 'Find', autocomplete: 'off', spellcheck: 'false' }), other = h('input', { class: 'to-field', type: 'text', placeholder: 'Replace with', 'aria-label': 'Replace with', autocomplete: 'off', spellcheck: 'false' });
  const said = h('span', { class: 'to-saying', role: 'status', style: { position: 'absolute', right: '10px', top: '8px', 'pointer-events': 'none', 'font-variant-numeric': 'tabular-nums' } });
  const options: { matchCase?: boolean; wholeWords?: boolean; regex?: boolean; anyWord?: boolean } = {};
  const tell = (found: Found | Promise<Found>): void => {
    void Promise.resolve(found).then(({ at, of }) => { said.textContent = !field.value ? '' : of ? `${at.toLocaleString()} of ${of.toLocaleString()}` : 'None'; }, () => { said.textContent = 'None'; });
  };
  const look = (): void => { tell(actions.find(field.value, options)); };
  let timer: ReturnType<typeof setTimeout> | undefined;
  field.addEventListener('input', () => { delete options.anyWord; clearTimeout(timer); timer = setTimeout(look, 120); });
  const toggle = (name: keyof typeof options, label: string, text: string): HTMLElement => {
    const one = button(label, h('span', { style: { 'font-size': '12px', 'font-weight': '600' } }, text), () => {
      delete options.anyWord;
      options[name] = !options[name];
      setAttribute(one, 'aria-pressed', String(options[name]));
      look();
    });
    setAttribute(one, 'aria-pressed', 'false');
    return one;
  };
  const row = (...parts: readonly Node[]): HTMLElement => h('div', { style: { display: 'flex', 'align-items': 'center', gap: '4px' } }, ...parts);
  const second = row(other, button('Replace', 'Replace', () => { tell(actions.replace(other.value)); }), button('Replace all', 'All', () => { tell(actions.replaceAll(other.value)); }));
  second.style.marginTop = '6px';
  second.classList.add('to-writes');
  const element = h('div', { class: 'to-float', role: 'search' },
    row(h('div', { style: { position: 'relative', flex: '1', 'min-width': '0' } }, field, said), button('Previous', icon(up), () => { tell(actions.step(-1)); }), button('Next', icon(down), () => { tell(actions.step(1)); }), button('Close', icon(close), () => { leave(); })),
    second, h('div', { style: { display: 'flex', gap: '2px', 'margin-top': '6px' } }, toggle('matchCase', 'Match case', 'Aa'), toggle('wholeWords', 'Whole words', 'ab|'), toggle('regex', 'Regular expression', '.*')));
  const leave = (): void => { clearTimeout(timer); element.remove(); actions.close(); };
  element.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') leave();
    else if (event.key === 'Enter' && event.target === field) tell(actions.step(event.shiftKey ? -1 : 1));
    else if (event.key === 'Enter' && event.target === other) tell(actions.replace(other.value));
    else { if (!event.ctrlKey && !event.metaKey) event.stopPropagation(); return; }
    event.preventDefault();
    event.stopPropagation();
  });
  return {
    element,
    show({ text, anyWord, isReplacing, isQuiet }) {
      if (text) {
        field.value = text;
        delete options.anyWord;
        if (anyWord) options.anyWord = anyWord;
        look();
      }
      if (isQuiet) return;
      const first = isReplacing && field.value && other.offsetParent ? other : field;
      first.focus();
      first.select();
    },
  };
}
