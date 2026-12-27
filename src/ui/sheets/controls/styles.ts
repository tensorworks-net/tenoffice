// The styles that cells can have, each as a cell that has it.
import { applyStyle } from '../../../sheets/edit/formats.ts';
import { BUILT_IN_STYLES } from '../../../sheets/built-in.ts';
import type { CellBorder, NamedStyle } from '../../../sheets/model.ts';
import type { Color } from '../../../core/color.ts';
import { h, onPress } from '../../kit/dom.ts';
import type { SheetsUi } from '../ui.ts';

export function stylePanel(ui: SheetsUi, close: () => void): Node {
  const { document: { styles }, palette, cellFormat: { style: now = 'Normal' } } = ui, all = Object.entries({ ...BUILT_IN_STYLES, ...styles }).filter(([, { hidden }]) => !hidden);
  const css = (color: Color | undefined): string | undefined => (color && !('auto' in color) ? palette.css(color) : undefined), line = (border: CellBorder | undefined): string | undefined => (border ? `${border.style === 'thick' ? 2 : 1}px ${border.style === 'double' ? 'double' : 'solid'} ${css(border.color) ?? '#000'}` : undefined);
  const groups = [['', ['Normal', 'Good', 'Bad', 'Neutral']], ['Headings', ['Title', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Total']], ['Data', ['Calculation', 'Check Cell', 'Explanatory Text', 'Input', 'Linked Cell', 'Note', 'Output', 'Warning Text']]] as const, named = new Set<string>(groups.flatMap(([, names]) => names));
  const tile = ([name, { format: { fill, font, borders } }]: readonly [string, NamedStyle]): HTMLElement => {
    const one = h('button', { class: 'to-tile', type: 'button', 'aria-checked': name === now ? 'true' : undefined, title: name, style: {
      'justify-content': 'flex-start', 'min-height': '30px', padding: '2px 8px', overflow: 'hidden', 'white-space': 'nowrap', 'border-radius': '3px', background: (fill?.type === 'pattern' ? css(fill.color) : undefined) ?? '#fff', color: css(font?.color) ?? '#000',
      'font-weight': font?.bold ? '700' : '400', 'font-style': font?.italic ? 'italic' : 'normal', 'font-size': `${Math.max(11, Math.min(15, font?.size ?? 11))}px`, 'border-bottom': line(borders?.bottom), 'border-top': line(borders?.top),
    } }, name);
    onPress(one, () => { close(); ui.do((document, selection) => applyStyle(document, selection, name), 'formatCells'); }, 'touch');
    return one;
  };
  const gallery = (some: readonly (readonly [string, NamedStyle])[]) => h('div', { class: 'to-gallery', style: { '--columns': '4', gap: '4px', padding: '0 4px 4px', 'grid-template-columns': 'repeat(4, minmax(0, 1fr))' } }, ...some.map(tile));
  const accents = all.filter(([name]) => name.includes('Accent')), others = all.filter(([name]) => !named.has(name) && !name.includes('Accent'));
  return h('div', {}, ...groups.flatMap(([title, names]) => [title && h('div', { class: 'to-heading' }, title), gallery(names.flatMap((name) => all.filter(([one]) => one === name)))]),
    ...(accents.length ? [h('div', { class: 'to-heading' }, 'Accents'), gallery(accents)] : []), ...(others.length ? [h('div', { class: 'to-heading' }, 'Others'), gallery(others)] : []));
}
