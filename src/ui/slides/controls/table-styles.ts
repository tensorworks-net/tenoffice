// The styles that a table can have, each as a small table in the colors of the theme, and which of its rows and columns stand out.
import { tableStyles } from '../../../core/drawing/edit/gallery/index.ts';
import { table } from '../../../core/drawing/edit/insert.ts';
import { setTableStyle } from '../../../core/drawing/edit/table.ts';
import type { Drawing, DrawingTable } from '../../../core/drawing/model.ts';
import { paintOn } from '../../../slides/layout/paint.ts';
import { h } from '../../kit/dom.ts';
import type { SlidesUi } from '../ui.ts';
import { gallery, pictureOf, pictureTile } from './pictures.ts';

type Part = keyof NonNullable<DrawingTable['parts']>;
const PARTS: readonly (readonly [Part, string])[] = [['firstRow', 'Header row'], ['lastRow', 'Total row'], ['bandedRows', 'Banded rows'], ['firstColumn', 'First column'], ['lastColumn', 'Last column'], ['bandedColumns', 'Banded columns']];
const SIZE = { width: 300, height: 200 };

export function tableStylePanel(ui: SlidesUi, close: () => void): Node {
  const { cells, sheet } = ui, now = cells?.table.style, parts = cells?.table.parts ?? {};
  if (!cells || !sheet) return h('div', {});
  const change = (to: Parameters<typeof setTableStyle>[2]): void => { ui.change((document) => setTableStyle(document, { path: cells.path }, to)); };
  const sample = (style: string): Drawing => ({ ...table(5, 5, { x: 4, y: 4, width: SIZE.width - 8, height: SIZE.height - 8 }, { style, parts: { firstRow: true, bandedRows: true, ...parts } }), id: 'sample' }) as Drawing;
  const ticks = PARTS.map(([part, label]) => {
    const box = h('input', { type: 'checkbox' });
    box.checked = parts[part] ?? false;
    box.addEventListener('change', () => { change({ parts: { [part]: box.checked } }); });
    return h('label', { class: 'to-tick', 'data-half': true }, box, label);
  });
  const groups = Map.groupBy(tableStyles(), ({ group = '' }) => group);
  return h('div', {}, h('div', { class: 'to-form', style: { gap: '4px 12px', 'padding-bottom': '8px' } }, ...ticks), h('div', { style: { 'max-height': '330px', overflow: 'auto' } }, ...[...groups].flatMap(([name, styles]) => [
    h('div', { class: 'to-heading' }, name.startsWith('Best') ? 'For this theme' : name),
    gallery(5, styles.map(({ id, name: label }) => pictureTile(label, pictureOf(ui, 50, SIZE, () => paintOn(sheet, 'slide', sample(id), ui.view.environment)), () => { close(); change({ style: id }); }, { on: id === now, isTold: true }))),
  ])));
}
