import { FILE_CONTROLS } from '../../file/controls.ts';
import type { Control } from '../../kit/control.ts';
import { redo, undo } from '../../kit/icons/base.ts';
import { wrap, wrapInline } from '../../kit/icons/draw.ts';
import { zoomControls } from '../../kit/zoom.ts';
import { CHART_CONTROLS } from '../../drawing/chart-controls.ts';
import { DRAWING_CONTROLS } from '../../drawing/controls.ts';
import type { Wrapping } from '../../../word/edit/drawings.ts';
import type { WordUi } from '../ui.ts';
import { WORD_CITATIONS } from './citations.ts';
import { WORD_INSERT } from './insert.ts';
import { WORD_MERGE } from './merge.ts';
import { WORD_PAGE, WORD_VIEW } from './page.ts';
import { WORD_REVIEW } from './review.ts';
import { WORD_TABLE } from './table.ts';
import { WORD_PARAGRAPH, WORD_TEXT } from './text.ts';

const WRAPS: readonly (readonly [Wrapping, string])[] = [['inline', 'In the line'], ['square', 'Text around it'], ['tight', 'Text close around it'], ['topAndBottom', 'Text above and below'], ['behind', 'Behind the text'], ['inFront', 'In front of the text']];

// While a letter is seen that was made of the document there is nothing in it to be changed, so all that is for the text is off.
const BESIDE: ReadonlySet<string | undefined> = new Set(['File', 'View', 'Mail merge']);
const forText = (control: Control<WordUi>): Control<WordUi> => (BESIDE.has(control.group) ? control
  : { ...control, look: (ui) => ({ ...control.look?.(ui), ...(ui.letter && { off: true }) }) });

const ALL: readonly Control<WordUi>[] = [
  { id: 'undo', label: 'Undo', icon: undo, group: 'Edit', keys: 'Mod+Z', typed: true, look: ({ editor, isReadOnly }) => (editor.canUndo && !isReadOnly ? {} : { off: true }), run: ({ input }) => { input.undo(); } },
  { id: 'redo', label: 'Redo', icon: redo, group: 'Edit', keys: 'Mod+Y', typed: true, look: ({ editor, isReadOnly }) => (editor.canRedo && !isReadOnly ? {} : { off: true }), run: ({ input }) => { input.redo(); } },
  ...WORD_TEXT, ...WORD_PARAGRAPH, ...WORD_INSERT, ...WORD_CITATIONS, ...WORD_MERGE, ...WORD_TABLE,
  ...DRAWING_CONTROLS as readonly Control<WordUi>[],
  {
    id: 'draw-wrap', label: 'Wrap text', icon: wrap, kind: 'menu', group: 'Picture and shape', words: 'inline square tight behind front position', look: ({ drawn }) => (drawn.length ? {} : { off: true }),
    entries: () => WRAPS.map(([wrapping, label]) => ({
      label, icon: wrapping === 'inline' ? wrapInline : wrap,
      run: async (ui) => { const { setWrapping } = await import('../../../word/edit/drawings.ts'); ui.input.run((document, selection) => ('drawings' in selection ? setWrapping(document, selection, wrapping) : undefined)); },
    })),
  },
  ...CHART_CONTROLS as readonly Control<WordUi>[], ...FILE_CONTROLS as unknown as readonly Control<WordUi>[], ...WORD_PAGE, ...WORD_REVIEW, ...WORD_VIEW, ...zoomControls('zoom-actual') as unknown as readonly Control<WordUi>[],
];
export const WORD_CONTROLS: readonly Control<WordUi>[] = ALL.map(forText);
