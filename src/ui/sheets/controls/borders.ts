// Lines around cells: first how the line is to be, then where.
import type { Color } from '../../../core/color.ts';
import { allBorders, type BorderChange, outline, setBorders } from '../../../sheets/edit/borders.ts';
import type { CellBorder } from '../../../sheets/model.ts';
import { swatches } from '../../kit/content.ts';
import { h, icon, onPress, setStyle, svg } from '../../kit/dom.ts';
import { opens } from '../../kit/flyout.ts';
import * as icons from '../../kit/icons/table.ts';
import type { SheetsUi } from '../ui.ts';

const PLACES: readonly (readonly [string, string, (line: CellBorder) => BorderChange])[] = [
  ['All', icons.borderAll, allBorders], ['Outside', icons.borderOuter, outline], ['Inside', icons.borderInner, (line) => ({ insideHorizontal: line, insideVertical: line })], ['Between rows', icons.borderHorizontal, (line) => ({ insideHorizontal: line })], ['Between columns', icons.borderVertical, (line) => ({ insideVertical: line })],
  ['Top', icons.borderTop, (line) => ({ top: line })], ['Bottom', icons.borderBottom, (line) => ({ bottom: line })], ['Left', icons.borderLeft, (line) => ({ left: line })], ['Right', icons.borderRight, (line) => ({ right: line })],
  ['None', icons.borderNone, () => ({ ...allBorders(null), diagonalUp: null, diagonalDown: null })],
];
const LINES: readonly (readonly [CellBorder['style'], string, number, string?])[] = [['thin', 'Thin', 1], ['medium', 'Medium', 2], ['thick', 'Thick', 3], ['dashed', 'Dashes', 1, '4 3'], ['dotted', 'Dots', 1, '1 2'], ['double', 'Double', 1]];

const last: { style: CellBorder['style']; color: Color | undefined } = { style: 'thin', color: undefined }; // the next cells get the same

export function borderPanel(ui: SheetsUi, close: () => void): Node {
  const tiles = LINES.map(([style, label, width, dash]) => {
    const line = (y: number) => svg('path', { d: `M3 ${y}h26`, stroke: 'currentColor', 'stroke-width': width, fill: 'none', ...(dash && { 'stroke-dasharray': dash }) });
    const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': label, title: label, 'aria-pressed': String(last.style === style), style: { 'min-height': '28px' } }, svg('svg', { viewBox: '0 0 32 12', width: 32, height: 12 }, ...(style === 'double' ? [line(4.5), line(7.5)] : [line(6)])));
    onPress(tile, () => {
      last.style = style;
      for (const [i, other] of tiles.entries()) other.setAttribute('aria-pressed', String(LINES[i]![0] === style));
    });
    return tile;
  });
  const dot = h('i', { style: { width: '18px', height: '18px', 'border-radius': '3px', 'box-shadow': 'inset 0 0 0 1px #ffffff66' } }), color = h('button', { class: 'to-item', type: 'button' }, dot, h('span', {}, 'Color of the line'));
  const show = (): void => { setStyle(dot, { background: last.color ? ui.palette.css(last.color) : '#000' }); };
  show();
  opens(ui.kit, color, (byKeys) => { ui.kit.open({ anchor: color, side: true, byKeys, label: 'Color', content: swatches(ui.palette, undefined, (picked) => { last.color = picked; ui.kit.closeAt(color); show(); }) }); });
  return h('div', {},
    h('div', { class: 'to-gallery', style: { '--columns': '5' } }, ...PLACES.map(([label, path, change]) => {
      const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': label, title: label }, icon(path));
      onPress(tile, () => { close(); ui.do((document, selection) => setBorders(document, selection, change({ style: last.style, ...(last.color && { color: last.color }) })), 'formatCells'); });
      return tile;
    })), h('div', { class: 'to-line' }), h('div', { class: 'to-gallery', style: { '--columns': '6' } }, ...tiles), color);
}
