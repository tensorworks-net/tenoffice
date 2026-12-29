// What somebody draws with, and what a press on the page does.
import type { Control } from '../../kit/control.ts';
import { redo, undo } from '../../kit/icons/base.ts';
import { MODES, TOOLS } from '../tools.ts';
import type { ChartUi } from '../ui.ts';

const modeOf = ({ mode }: ChartUi) => MODES.find((one) => one.mode === mode)!;

export const TOOL_CONTROLS: readonly Control<ChartUi>[] = [
  { id: 'mode', label: 'Mode', icon: MODES[0]!.icon, kind: 'menu', group: 'Tools', words: 'select pan laser', look: (ui) => ({ icon: modeOf(ui).icon }), entries: () => MODES.map(({ mode }) => `mode-${mode}`) },
  ...MODES.map(({ mode, label, icon, key }): Control<ChartUi> => ({
    id: `mode-${mode}`, label, icon, keys: key, typed: true, group: 'Tools', one: true, look: (ui) => ({ on: ui.mode === mode && !ui.using }), run: (ui) => { if (mode === 'select') ui.stopUsing(); else ui.setMode(mode); },
  })),
  ...TOOLS.map(({ id, label, icon, key, tool }): Control<ChartUi> => ({ id, label, icon, keys: key, typed: true, group: 'Shapes', words: 'draw insert', look: (ui) => ({ on: ui.using?.id === id }), run: (ui) => { ui.use(id, label, tool); } })),
  { id: 'undo', label: 'Undo', icon: undo, group: 'Edit', keys: 'Mod+Z', typed: true, look: ({ editor }) => ({ off: !editor.canUndo }), run: ({ input }) => { input.undo(); } },
  { id: 'redo', label: 'Redo', icon: redo, group: 'Edit', keys: 'Mod+Shift+Z', typed: true, look: ({ editor }) => ({ off: !editor.canRedo }), run: ({ input }) => { input.redo(); } },
];
