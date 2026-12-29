// Everything there is to do, found by its name, for whoever does not know where it is or does not want to look for it.
import { type Desk, hasContent, contentOf, run } from './content.ts';
import { type Control, lookOf } from './control.ts';
import { h, icon, onPress, setAttribute } from './dom.ts';
import { keysText } from './keys.ts';

const MOST = 12;

// How well a control goes with what was typed; 0 for not at all. Every word has to be in it somewhere.
export function fits({ label, group = '', words = '' }: Pick<Control<never>, 'label' | 'group' | 'words'>, typed: string): number {
  const name = label.toLowerCase(), all = `${name} ${group} ${words}`.toLowerCase(), wanted = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!wanted.every((word) => all.includes(word))) return 0;
  return 1 + wanted.reduce((sum, word) => sum + (name.startsWith(word) ? 4 : name.includes(` ${word}`) ? 3 : name.includes(word) ? 2 : ` ${all}`.includes(` ${word}`) ? 1 : 0), 0) + (name === typed.toLowerCase() ? 10 : 0);
}

export function searchPanel<A>(desk: Desk<A>, leave: (control: Control<A>) => boolean = () => false): Node {
  const { kit, on, controls } = desk, all = [...controls.values()].filter((control) => !leave(control) && !lookOf(control, on).gone);
  const field = h('input', { class: 'to-field', type: 'text', role: 'combobox', 'aria-label': 'Search commands', placeholder: 'Search commands', 'data-first': true, autocomplete: 'off', spellcheck: 'false' });
  const list = h('div', { class: 'to-list', style: { 'padding-top': '6px' } });
  let active = 0, rows: HTMLElement[] = [];

  const take = (control: Control<A>, row: HTMLElement): void => {
    if (!hasContent(control)) {
      kit.closeAll(true);
      run(desk, () => (control as Extract<Control<A>, { run: unknown }>).run(on, row), 'picks' in control && control.picks);
      return;
    }
    kit.track(contentOf(desk, control).then((content) => { if (content && row.isConnected) kit.open({ anchor: row, content: content.node, role: content.role, label: control.label, side: true, byKeys: true, ...(content.width && { width: content.width }) }); }));
  };
  const mark = (to: number): void => {
    active = Math.max(0, Math.min(rows.length - 1, to));
    for (const [at, row] of rows.entries()) setAttribute(row, 'data-active', at === active);
  };
  const show = (): void => {
    const typed = field.value.trim();
    const found = typed ? all.map((control) => [control, fits(control, typed)] as const).filter(([, how]) => how > 0).sort(([, a], [, b]) => b - a).slice(0, MOST) : [];
    rows = found.map(([control]) => {
      const { off } = lookOf(control, on), row = h('button', { class: 'to-item', type: 'button', disabled: off }, control.icon ? icon(control.icon) : h('i', {}), h('span', {}, control.label), h('kbd', {}, control.keys ? keysText(control.keys) : control.group));
      onPress(row, () => { take(control, row); }, control.kind === undefined && control.picks ? 'touch' : undefined);
      return row;
    });
    list.replaceChildren(...(typed && !rows.length ? [h('div', { class: 'to-heading' }, 'Nothing found')] : rows));
    mark(0);
  };
  field.addEventListener('input', show);
  field.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') mark(active + (event.key === 'ArrowDown' ? 1 : -1));
    else if (event.key === 'Enter') rows[active]?.click();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  return h('div', {}, field, list);
}
