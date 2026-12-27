import type { Control } from '../../kit/control.ts';
import { redo, undo } from '../../kit/icons/base.ts';
import { percent, ZOOM_CONTROLS } from '../../kit/zoom.ts';
import { CHART_CONTROLS } from '../../drawing/chart-controls.ts';
import type { SlidesUi } from '../ui.ts';
import { SLIDES_INSERT } from './insert.ts';
import { SLIDES_MASTER } from './master.ts';
import { SLIDES_SLIDE } from './slide.ts';
import { SLIDES_TABLE } from './table.ts';
import { SLIDES_TEXT } from './text.ts';

// Later ones take the place of earlier ones with the same name.
export const SLIDES_CONTROLS: readonly Control<SlidesUi>[] = [
  { id: 'undo', label: 'Undo', icon: undo, group: 'Edit', keys: 'Mod+Z', typed: true, look: ({ editor }) => (editor.canUndo ? {} : { off: true }), run: ({ input }) => { input.undo(); } },
  { id: 'redo', label: 'Redo', icon: redo, group: 'Edit', keys: 'Mod+Y', typed: true, look: ({ editor }) => (editor.canRedo ? {} : { off: true }), run: ({ input }) => { input.redo(); } },
  ...SLIDES_TEXT, ...SLIDES_INSERT, ...SLIDES_TABLE, ...CHART_CONTROLS as readonly Control<SlidesUi>[], ...SLIDES_SLIDE, ...SLIDES_MASTER,
  ...ZOOM_CONTROLS as unknown as readonly Control<SlidesUi>[],
  { id: 'zoom', label: 'Fit to the window', text: true, group: 'View', keys: 'Mod+0', words: 'zoom 100% actual size', look: ({ zoom }) => ({ value: percent(zoom.now) }), run: ({ zoom }) => { zoom.set(zoom.isFit ? 1 : undefined); } },
];
