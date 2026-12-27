// The bullets and numbers to choose from, each as three lines would look.
import { bulletLevels, numberLevels, outlineLevels, toggleList } from '../../../word/edit/lists.ts';
import { listIn } from '../../../word/edit/lists.ts';
import type { ListLevel } from '../../../word/model.ts';
import { h, onPress } from '../../kit/dom.ts';
import type { WordUi } from '../ui.ts';

const BULLETS: readonly (readonly [string, string])[] = [['•', 'Dot'], ['◦', 'Ring'], ['▪', 'Square'], ['■', 'Large square'], ['–', 'Dash'], ['➢', 'Arrowhead'], ['→', 'Arrow'], ['✓', 'Check'], ['❖', 'Diamonds'], ['★', 'Star']];

// The same list with other levels: it is taken off first where there is one, for else it would only be switched off.
function put(ui: WordUi, kind: 'bullet' | 'number', levels: readonly ListLevel[]): void {
  if (listIn(ui.document, ui.at)?.kind === kind) ui.text((document, at) => toggleList(document, at, kind), 'list');
  ui.text((document, at) => toggleList(document, at, kind, levels), 'list');
}

export function bulletKinds(ui: WordUi, close: () => void): Node {
  return h('div', { class: 'to-gallery', style: { '--columns': '5' } }, ...BULLETS.map(([text, label]) => {
    const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': label, title: label, style: { 'font-size': '18px', 'min-height': '44px' } }, text);
    onPress(tile, () => { close(); put(ui, 'bullet', bulletLevels([{ text }, { text: '◦' }, { text: '▪' }])); });
    return tile;
  }));
}

const NUMBERS: readonly (readonly [lines: readonly string[], levels: () => ListLevel[]])[] = [
  [['1.', '2.', '3.'], () => numberLevels()],
  [['1)', '2)', '3)'], () => numberLevels(undefined, '%)')],
  [['A.', 'B.', 'C.'], () => numberLevels(['upperLetter', 'decimal', 'lowerLetter'])],
  [['a)', 'b)', 'c)'], () => numberLevels(['lowerLetter', 'lowerRoman', 'decimal'], '%)')],
  [['I.', 'II.', 'III.'], () => numberLevels(['upperRoman', 'upperLetter', 'decimal'])],
  [['1.', '1.1.', '1.1.1.'], () => outlineLevels()],
];

export function numberKinds(ui: WordUi, close: () => void): Node {
  return h('div', { class: 'to-gallery', style: { '--columns': '3' } }, ...NUMBERS.map(([lines, levels]) => {
    const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': lines.join(' '), style: { display: 'grid', gap: '3px', padding: '8px 10px', 'font-size': '12px' } },
      ...lines.map((line) => h('span', { style: { display: 'flex', gap: '6px', 'align-items': 'center' } }, line, h('i', { style: { flex: '1', height: '1px', background: 'currentColor', opacity: '0.5' } }))));
    onPress(tile, () => { close(); put(ui, 'number', levels()); });
    return tile;
  }));
}
