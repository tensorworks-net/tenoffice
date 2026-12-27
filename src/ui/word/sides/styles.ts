// The styles of the document: to give one, to make one of what is selected, to change one so that it is like that.
import { applyStyle, createStyle, removeStyle, stylesOf, updateStyle } from '../../../word/edit/styles.ts';
import { entryOf } from '../../../core/entries.ts';
import type { WordDocument } from '../../../word/model.ts';
import { h, icon, onPress, setAttribute } from '../../kit/dom.ts';
import { ask } from '../../kit/form.ts';
import { dots, plus } from '../../kit/icons/base.ts';
import { styleOptions } from '../controls/text.ts';
import type { WordUi } from '../ui.ts';

export function showStyles(ui: WordUi): void {
  ui.shell.side('styles', 'Styles', (refreshed) => {
    const list = h('div', { style: { 'padding-bottom': '12px' } }), add = h('button', { class: 'to-entry', type: 'button', style: { display: 'flex', gap: '8px', 'align-items': 'center' } }, icon(plus, 16), 'New style from selection');
    onPress(add, () => { void create(ui); });
    let shown: WordDocument['styles'] | undefined, rows: { readonly id: string; readonly element: HTMLElement }[] = [];
    const show = (): void => {
      const { document } = ui;
      if (document.styles !== shown) {
        shown = document.styles;
        rows = styleOptions(document).map(({ value: id, label, style }) => {
          const name = h('button', { class: 'to-entry', type: 'button' }, h('span', { ...(style && { style }) }, label)), more = h('button', { class: 'to-b', type: 'button', 'aria-label': `More for ${label}`, style: { background: 'none', color: 'inherit' } }, icon(dots, 16));
          onPress(name, () => { ui.text((now, at) => applyStyle(now, at, id)); }, 'touch');
          onPress(more, (event) => {
            const custom = entryOf(ui.document.styles, id)?.custom;
            ui.shell.openMenu(event, [
              { label: 'Change to match selection', run: () => { ui.text((now, at) => updateStyle(now, at, id)); } }, ...(custom ? [{ label: 'Delete style', run: () => { ui.text((now, at) => removeStyle(now, at, id)); } }] : []),
            ]);
          });
          return { id, element: h('div', { class: 'to-entry', style: { display: 'flex', padding: '0' } }, name, more) };
        });
        list.replaceChildren(add, ...rows.map(({ element }) => element));
      }
      const { paragraph, character } = ui.takesText ? stylesOf(document, ui.at) : {};
      for (const { id, element } of rows) setAttribute(element, 'aria-current', id === (character ?? paragraph) ? 'true' : undefined);
    };
    refreshed(show);
    show();
    return { element: list };
  });
}

async function create(ui: WordUi): Promise<void> {
  const given = await ask(ui.kit, 'New style', { width: 340, fields: { name: { kind: 'text', label: 'Name' }, type: { kind: 'choice', label: 'For', value: 'paragraph', options: [['paragraph', 'Paragraphs'], ['character', 'Letters']] } }, done: 'Create', check: ({ name }) => (name.trim() ? undefined : 'A style needs a name') });
  if (given) ui.text((document, at) => createStyle(document, at, given.name.trim(), given.type as 'paragraph'));
}
