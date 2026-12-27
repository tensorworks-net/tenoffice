// Lines around paragraphs, and around the cells of a table.
import type { Patch } from '../../../core/text/delta.ts';
import type { BorderLine, ParagraphProps } from '../../../core/text/properties.ts';
import { setBorders, type BorderChoice } from '../../../word/edit/tables/look.ts';
import type { Entries, Item } from '../../kit/control.ts';
import * as icons from '../../kit/icons/table.ts';
import type { WordUi } from '../ui.ts';

export const THIN: BorderLine = { style: 'single', width: 0.5, color: { auto: true } };
const PARAGRAPH: BorderLine = { ...THIN, space: 1 }, BESIDE: BorderLine = { ...THIN, space: 4 };

export function paragraphBorders(): Entries<WordUi> {
  const item = (label: string, icon: string, change: Patch<ParagraphProps>): Item<WordUi> => ({ label, icon, run: (ui) => { ui.formatParagraphs(change); } });
  return [
    item('Below', icons.borderBottom, { borderBottom: PARAGRAPH }), item('Above', icons.borderTop, { borderTop: PARAGRAPH }), item('Left', icons.borderLeft, { borderStart: BESIDE }), item('Right', icons.borderRight, { borderEnd: BESIDE }),
    item('Box', icons.borderOuter, { borderTop: PARAGRAPH, borderBottom: PARAGRAPH, borderStart: BESIDE, borderEnd: BESIDE }), item('Between', icons.borderHorizontal, { borderBetween: PARAGRAPH }), '-',
    item('None', icons.borderNone, { borderTop: null, borderBottom: null, borderStart: null, borderEnd: null, borderBetween: null }),
  ];
}

const CELLS: readonly (readonly [BorderChoice | 'none', string, string])[] = [
  ['all', 'All', icons.borderAll], ['outside', 'Outside', icons.borderOuter], ['inside', 'Inside', icons.borderInner], ['top', 'Top', icons.borderTop], ['bottom', 'Bottom', icons.borderBottom],
  ['start', 'Left', icons.borderLeft], ['end', 'Right', icons.borderRight], ['insideHorizontal', 'Between rows', icons.borderHorizontal], ['insideVertical', 'Between columns', icons.borderVertical], ['none', 'None', icons.borderNone],
];

export const cellBorders = (): Entries<WordUi> => CELLS.map(([choice, label, icon]) => ({ label, icon, run: (ui) => ui.text((document, at) => setBorders(document, at, choice === 'none' ? 'all' : choice, choice === 'none' ? null : THIN)) }));
