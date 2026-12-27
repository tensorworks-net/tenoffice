// The styles of tables, each as a small table in its colors, and which of their parts are seen.
import { setTableStyle } from '../../../sheets/edit/tables.ts';
import type { Color } from '../../../core/color.ts';
import { presetStyleNames } from '../../../sheets/layout/styles/presets.ts';
import { tableStyle } from '../../../sheets/layout/styles/tables.ts';
import type { SheetTable, TableStyle } from '../../../sheets/model.ts';
import { h, onPress, svg } from '../../kit/dom.ts';
import { tableHere } from '../here.ts';
import type { SheetsUi } from '../ui.ts';

type Parts = NonNullable<SheetTable['style']>;
const OPTIONS: readonly (readonly [keyof Omit<Parts, 'name'>, string])[] = [['rowStripes', 'Banded rows'], ['columnStripes', 'Banded columns'], ['firstColumn', 'First column'], ['lastColumn', 'Last column']];

export function tableStylePanel(ui: SheetsUi, close: () => void): Node {
  const { document } = ui, now = (): Parts => tableHere(ui)?.table.style ?? {}, set = (change: Parts): void => { ui.do((there, selection) => setTableStyle(there, selection, { ...now(), ...change })); };
  const names = [...Object.keys(document.tableStyles ?? {}), ...presetStyleNames().filter((name) => name.startsWith('TableStyle'))];
  const ticks = OPTIONS.map(([part, label]) => {
    const box = h('input', { type: 'checkbox' });
    box.checked = now()[part] ?? false;
    box.addEventListener('change', () => { set({ [part]: box.checked }); });
    return h('label', { class: 'to-tick', 'data-half': true }, box, label);
  });
  return h('div', {}, h('div', { class: 'to-form', style: { gap: '4px 12px', 'padding-bottom': '8px' } }, ...ticks), h('div', { class: 'to-gallery', style: { '--columns': '5', 'max-height': '260px', overflow: 'auto' } }, ...names.map((name) => {
    const label = name.replace('TableStyle', '').replace(/(?<!\d)\d+$/, ' $&'), tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': label, title: label, 'aria-checked': name === now().name ? 'true' : undefined }, picture(ui, tableStyle(document, name)));
    onPress(tile, () => { close(); set({ name }); }, 'touch');
    return tile;
  })));
}

function picture({ palette }: SheetsUi, style: TableStyle | undefined): SVGElement {
  const fillOf = (part: string): Color | undefined => { const fill = new Map(Object.entries(style?.parts ?? {})).get(part)?.format?.fill; return fill?.type === 'pattern' ? fill.color ?? fill.background : undefined; };
  const css = (color: Color | undefined): string | undefined => (color && !('auto' in color) ? palette.css(color) : undefined), whole = style?.parts['wholeTable']?.format, lines = css(whole?.borders?.top?.color ?? whole?.borders?.bottom?.color) ?? '#bbb';
  const rowFill = (row: number): string => css(row ? fillOf(row % 2 ? 'firstRowStripe' : 'secondRowStripe') : fillOf('headerRow')) ?? css(fillOf('wholeTable')) ?? '#fff';
  return svg('svg', { viewBox: '0 0 44 32', width: 44, height: 32 }, ...[0, 1, 2, 3].flatMap((row) => [svg('rect', { x: 0.5, y: row * 7.75 + 0.5, width: 43, height: 7.75, fill: rowFill(row), stroke: lines, 'stroke-width': 0.6 }), svg('path', { d: `M4 ${row * 7.75 + 4.4}h9M18 ${row * 7.75 + 4.4}h9M32 ${row * 7.75 + 4.4}h8`, stroke: row || !fillOf('headerRow') ? '#555' : '#fff', 'stroke-width': 1 })]));
}
