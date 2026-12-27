// Pasting only a part of what was copied, or working with it. Of what was copied here all is known; of anything else there is a text.
import { type CellClip, copy } from '../../sheets/edit/clip.ts';
import { pasteText } from '../../sheets/edit/exchange.ts';
import { paste, type PasteOptions } from '../../sheets/edit/paste.ts';
import type { Entries, Item } from '../kit/control.ts';
import type { SheetsUi } from './ui.ts';

export function pasteEntries(ui: SheetsUi): Entries<SheetsUi> {
  const { copied } = ui;
  let clip: CellClip | undefined;
  const item = (label: string, options: PasteOptions): Item<SheetsUi> => ({ label, run: () => {
    clip ??= copied && copy(copied.document, copied.selection, ui.context);
    if (clip && !ui.do((document, selection) => paste(document, selection, clip!, options), options.what === 'formats' ? 'formatCells' : undefined)) ui.kit.say('It does not fit here');
  } });
  if (!copied) return [{ label: 'Text without formats', run: async () => {
    try {
      const text = await navigator.clipboard.readText();
      ui.do((document, selection) => pasteText(document, selection, text, ui.context));
    } catch { ui.kit.say('Press Ctrl+Shift+V for this'); }
  } }];
  return [
    item('Values', { what: 'values' }), item('Values and number formats', { what: 'valuesAndNumbers' }), item('Formulas', { what: 'formulas' }), item('Formats', { what: 'formats' }), item('All but borders', { what: 'allButBorders' }), item('Column widths', { what: 'widths' }), item('Comments', { what: 'comments' }), item('Rules for what is typed', { what: 'validations' }), '-',
    item('Rows as columns', { transpose: true }), item('Without empty cells', { skipBlanks: true }), item('Links to the cells', { link: true }), '-',
    item('Add', { what: 'values', operation: '+' }), item('Subtract', { what: 'values', operation: '-' }), item('Multiply', { what: 'values', operation: '*' }), item('Divide', { what: 'values', operation: '/' }),
  ];
}
