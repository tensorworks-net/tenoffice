// The headings beside the text, to go to one.
import { chapterAt, outlineOf } from '../../../word/edit/outline.ts';
import { select } from '../../../core/text/edit/selection.ts';
import type { WordDocument } from '../../../word/model.ts';
import { h, onPress, setAttribute } from '../../kit/dom.ts';
import type { WordUi } from '../ui.ts';

export function showChapters(ui: WordUi): void {
  ui.shell.side('chapters', 'Outline', (refreshed) => {
    const list = h('div', { style: { 'padding-bottom': '12px' } });
    let shown: WordDocument['body'] | undefined, rows: { readonly from: number; readonly element: HTMLElement }[] = [];
    const show = (): void => {
      const { document } = ui;
      if (document.body !== shown) {
        shown = document.body;
        const all = outlineOf(document), top = Math.min(...all.map(({ level }) => level));
        rows = all.map(({ text, label, level, from }) => {
          const element = h('button', { class: 'to-entry', type: 'button', style: { 'padding-left': `${14 + 14 * (level - top)}px` } }, `${label} ${text}`.trim() || 'Untitled');
          onPress(element, () => { ui.select(select(['body'], from)); }, 'touch');
          return { from, element };
        });
        list.replaceChildren(...(rows.length ? rows.map(({ element }) => element) : [h('p', { style: { margin: '4px 14px', color: 'var(--to-muted)' } }, 'Headings are listed here')]));
      }
      const here = ui.takesText && ui.at.focus.path.length === 1 ? chapterAt(document, ui.at)?.from : undefined;
      for (const { from, element } of rows) setAttribute(element, 'aria-current', from === here ? 'true' : undefined);
    };
    refreshed(show);
    show();
    return { element: list };
  }, 'left');
}
