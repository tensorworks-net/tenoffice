// What the keyboard can do, in one window.
import { h } from '../kit/dom.ts';
import { openDialog } from '../kit/form.ts';
import { keysText } from '../kit/keys.ts';
import { MODES, TOOLS } from './tools.ts';
import type { ChartUi } from './ui.ts';

const GROUPS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  ['Tools', [...TOOLS.map(({ label, key }) => [label, key] as const), ...MODES.map(({ label, key }) => [label, key] as const), ['Back to the pointer', 'Esc']]],
  ['Editing', [
    ['Undo', 'Mod+Z'], ['Redo', 'Mod+Shift+Z'], ['Duplicate', 'Mod+D'], ['Delete', 'Delete'], ['Select all', 'Mod+A'], ['Group', 'Mod+G'], ['Ungroup', 'Mod+Shift+G'], ['Write in a shape', 'Enter'], ['Next shape', 'Tab'], ['Move', 'Arrows'], ['Move further', 'Shift+Arrows'],
  ]],
  ['View', [['Move the page', 'Space + drag'], ['Zoom', 'Mod+wheel'], ['As large as fits', 'Mod+0'], ['Show grid', "Mod+'"], ['Find', 'Mod+F'], ['Search commands', 'Mod+/']]],
];

export function showShortcuts(ui: ChartUi): void {
  openDialog(ui.kit, 'Keyboard shortcuts', h('div', { class: 'to-keys' }, ...GROUPS.map(([title, keys]) => h('section', {}, h('div', { class: 'to-heading' }, title), ...keys.map(([what, key]) => h('div', {}, h('span', {}, what), h('kbd', {}, keysText(key))))))), { width: 660 });
}
