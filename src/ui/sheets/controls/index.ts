// All that can be in the toolbars and menus of a workbook.
import { CHART_CONTROLS } from '../../drawing/chart-controls.ts';
import { DRAWING_CONTROLS } from '../../drawing/controls.ts';
import { FILE_CONTROLS } from '../../file/controls.ts';
import type { Control } from '../../kit/control.ts';
import * as base from '../../kit/icons/base.ts';
import { ZOOM_CONTROLS } from '../../kit/zoom.ts';
import { PARAGRAPH_CONTROLS, TEXT_CONTROLS } from '../../text/controls.ts';
import type { SheetsUi } from '../ui.ts';
import { inWords, type Summary } from '../summary.ts';
import { CELLS } from './cells.ts';
import { NUMBERS } from './numbers.ts';
import { STRUCTURE } from './structure.ts';

// Letters may change while somebody writes, and a function goes into what is written. Before anything else that is entered.
const ALONG: ReadonlySet<string> = new Set([...TEXT_CONTROLS, ...PARAGRAPH_CONTROLS].map(({ id }) => id).concat('functions', 'comments', 'sums-of'));
const entersFirst = (control: Control<SheetsUi>): Control<SheetsUi> => ((control.kind === undefined || control.kind === 'button') && !ALONG.has(control.id)
  ? { ...control, run: (ui, anchor) => (ui.input.finish() ? control.run(ui, anchor) : undefined) } : control);

// In a small window only the first of it: the others are a press away.
function said({ numbers, sum, count, code }: Summary, locale: string | undefined): string {
  const counted = `Count ${count.toLocaleString(locale ?? 'en-US')}`;
  if (numbers < 2) return counted;
  const total = `Sum ${inWords(sum, code, locale)}`;
  return window.innerWidth < 600 ? total : `${total}\u2003Average ${inWords(sum / numbers, code, locale)}\u2003${counted}`;
}

const ALL: readonly Control<SheetsUi>[] = [
  { id: 'undo', label: 'Undo', icon: base.undo, group: 'Edit', keys: 'Mod+Z', typed: true, look: ({ editor, isReadOnly }) => ({ off: isReadOnly || !editor.canUndo }), run: ({ input }) => { input.undo(); } },
  { id: 'redo', label: 'Redo', icon: base.redo, group: 'Edit', keys: 'Mod+Y', typed: true, look: ({ editor, isReadOnly }) => ({ off: isReadOnly || !editor.canRedo }), run: ({ input }) => { input.redo(); } },
  { id: 'find', label: 'Find and replace', icon: base.search, group: 'Edit', keys: 'Mod+F', words: 'search', run: async (ui) => { (await import('../find.ts')).openFind(ui); } },
  { id: 'replace', label: 'Replace', icon: base.replace, group: 'Edit', keys: 'Mod+H', look: ({ isReadOnly }) => ({ off: isReadOnly }), run: async (ui) => { (await import('../find.ts')).openFind(ui, true); } },
  { id: 'paste-special', label: 'Paste only…', icon: base.paste, kind: 'menu', group: 'Edit', words: 'values formats transpose special', look: ({ isReadOnly, hasCells }) => ({ off: isReadOnly || !hasCells }), entries: async (ui) => (await import('../pasting.ts')).pasteEntries(ui) },
  ...CELLS, ...NUMBERS, ...STRUCTURE, ...DRAWING_CONTROLS as readonly Control<SheetsUi>[], ...CHART_CONTROLS as readonly Control<SheetsUi>[],
  {
    id: 'sums-of', label: 'Of the selected cells', text: true, group: 'View', words: 'sum average count', look: ({ summary, options: { locale } }) => ({ value: summary ? said(summary, locale) : '' }),
    run: async (ui, anchor) => { (await import('../copied.ts')).openSummary(ui, anchor); },
  },
];
export const SHEETS_CONTROLS: readonly Control<SheetsUi>[] = [...ALL.map(entersFirst), ...FILE_CONTROLS as unknown as readonly Control<SheetsUi>[], ...ZOOM_CONTROLS as readonly Control<SheetsUi>[]];
