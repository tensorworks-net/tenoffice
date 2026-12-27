// The menu of what was clicked with the other button.
import { isCaret } from '../../core/text/edit/selection.ts';
import { linkAt } from '../../word/edit/marks.ts';
import type { Entries } from '../kit/control.ts';
import * as base from '../kit/icons/base.ts';
import { comment } from '../kit/icons/insert.ts';
import * as page from '../kit/icons/page.ts';
import * as text from '../kit/icons/text.ts';
import { follow, removeLink } from './links.ts';
import type { WordUi } from './ui.ts';

export const MENU: Entries<WordUi> = [
  { label: 'Insert', icon: base.plus, menu: ['picture', 'table', 'shapes', 'text-box', 'chart', 'equation', 'symbol', 'link', 'date', 'checkbox', '-', 'page-break', 'section-break', 'rule', 'cover'] },
  { label: 'Format', icon: text.text, menu: ['style', 'styles', '-', 'font-dialog', 'paragraph-dialog', '-', 'case', 'smallCaps', 'superscript', 'subscript', 'clear-formatting', '-', 'multilevel', 'restart-list', 'continue-list', 'drop-cap', 'paragraph-shading', 'paragraph-borders', 'rtl'] },
  { label: 'Page', icon: page.page, menu: ['page-size', 'margins', 'orientation', 'columns', '-', 'header', 'footer', 'page-number', '-', 'watermark', 'page-color', 'page-borders', 'line-numbers', 'hyphenation', '-', 'page-dialog'] },
  { label: 'References', icon: page.contents, menu: ['contents', 'update-fields', '-', 'footnote', 'endnote', '-', 'caption', 'bookmark', 'cross-reference'] },
  { label: 'Review', icon: comment, menu: ['comments', 'track', 'markup', '-', 'next-change', 'previous-change', 'accept', 'reject', 'accept-all', 'reject-all', '-', 'word-count', 'protect'] }, '-',
  'find', 'chapters',
];

export function menuAt(ui: WordUi): Entries<WordUi> {
  const { selection, document, at, input } = ui, edit = (label: string, icon: string, command: 'cut' | 'copy' | 'paste', keys: string) => ({ label, icon, note: keys, run: async () => { await clipboard(ui, command); } });
  const both = [!ui.isReadOnly && edit('Cut', base.cut, 'cut', ''), edit('Copy', base.copy, 'copy', ''), !ui.isReadOnly && edit('Paste', base.paste, 'paste', '')] as const;
  if ('drawings' in selection) {
    const isPicture = ui.drawn.some(({ type }) => type === 'picture');
    return [...both, '-', ...(input.chart ? ['chart-kind', 'chart-data', 'chart-parts', 'chart-look', '-'] : []), ...(isPicture ? ['draw-crop', 'draw-replace'] : ['draw-fill', 'draw-line']), 'draw-wrap', 'draw-order', 'draw-turn', 'draw-group', 'draw-ungroup', '-', 'draw-size', 'draw-alt'];
  }
  const link = linkAt(document, at);
  return [
    ...both, '-',
    ...(link ? [{ label: 'Open link', icon: base.right, run: () => { follow(ui); } }, 'link', { label: 'Remove link', icon: text.unlink, run: () => { removeLink(ui); } }, '-'] : []),
    ...(ui.cells ? ['table-insert', 'table-delete-menu', 'table-merge', 'table-split', 'table-align', 'table-fill', 'table-borders', '-', 'table-dialog', '-'] : ['font-dialog', 'paragraph-dialog', '-']),
    ...(link ? [] : ['link']), 'comment', !isCaret(at) && 'clear-formatting',
  ];
}

// By the browser's own commands where it has them, for these ask nobody. Pasting is only for keys in some, and that is said.
export async function clipboard(ui: { focus(): void; readonly kit: { say(text: string): void }; readonly input: { readonly field: HTMLElement | undefined } }, command: 'cut' | 'copy' | 'paste'): Promise<void> {
  ui.focus();
  if (document.execCommand(command)) return;
  if (command !== 'paste') { ui.kit.say(`Press Ctrl+${command === 'cut' ? 'X' : 'C'} for this`); return; }
  try {
    const items = await navigator.clipboard.read(), data = new DataTransfer();
    for (const item of items) {
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (type.startsWith('image/')) data.items.add(new File([blob], `picture.${type.slice(6)}`, { type }));
        else data.setData(type, await blob.text());
      }
    }
    ui.input.field?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  } catch { ui.kit.say('Press Ctrl+V to paste'); }
}
