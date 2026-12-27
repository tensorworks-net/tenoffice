// The styles of tables, each as a small table in its colors.
import { resolveColor, type Color } from '../../../core/color.ts';
import { applyStyle } from '../../../word/edit/styles.ts';
import { setTableProps } from '../../../word/edit/tables/look.ts';
import { BUILT_IN_STYLES } from '../../../word/built-in.ts';
import type { Style, TableProps, WordDocument } from '../../../word/model.ts';
import { h, onPress, svg } from '../../kit/dom.ts';
import type { WordUi } from '../ui.ts';

const OPTIONS: readonly (readonly [keyof NonNullable<TableProps['look']>, string])[] = [['firstRow', 'Header row'], ['lastRow', 'Total row'], ['bandedRows', 'Banded rows'], ['firstColumn', 'First column'], ['lastColumn', 'Last column'], ['bandedColumns', 'Banded columns']];

export function tableStyles(ui: WordUi, close: () => void): Node {
  const { document } = ui, there = new Map(Object.entries({ ...BUILT_IN_STYLES, ...document.styles }).filter(([, { type, hidden }]) => type === 'table' && !hidden)), now = ui.cells?.table.props.style;
  const gallery = h('div', { class: 'to-gallery', style: { '--columns': '4', 'max-height': '260px', overflow: 'auto' } }, ...[...there].map(([id, style]) => {
    const tile = h('button', { class: 'to-tile', type: 'button', 'aria-label': style.name, title: style.name, 'aria-checked': id === now ? 'true' : undefined }, picture(document, style));
    onPress(tile, () => { close(); ui.text((document, at) => applyStyle(document, at, id)); }, 'touch');
    return tile;
  }));
  const look = ui.cells?.table.props.look ?? {};
  const ticks = OPTIONS.map(([name, label]) => {
    const box = h('input', { type: 'checkbox' });
    box.checked = Boolean(look[name]);
    box.addEventListener('change', () => { ui.text((document, at) => setTableProps(document, at, { look: { ...ui.cells?.table.props.look, [name]: box.checked } })); });
    return h('label', { class: 'to-tick', 'data-half': true }, box, label);
  });
  return h('div', {}, h('div', { class: 'to-form', style: { gap: '4px 12px', 'padding-bottom': '8px' } }, ...ticks), gallery);
}

function picture({ theme, settings: { colorMap } }: WordDocument, { table, cell, conditions }: Style): SVGElement {
  const css = (color: Color | undefined, none: string): string => {
    if (!color || 'auto' in color) return none;
    const [red, green, blue] = resolveColor(color, { ...(theme && { theme: theme.colors }), ...(colorMap && { map: colorMap }) });
    return `rgb(${red} ${green} ${blue})`;
  };
  const rowFill = (row: number): string => css((row === 0 ? conditions?.firstRow?.cell?.shading?.fill : row % 2 ? conditions?.oddRows?.cell?.shading?.fill : conditions?.evenRows?.cell?.shading?.fill) ?? cell?.shading?.fill, '#fff');
  const lines = css(table?.borders?.insideHorizontal?.color ?? table?.borders?.top?.color, table?.borders ? '#555' : 'none');
  const parts = [0, 1, 2, 3].flatMap((row) => [0, 1, 2].map((column) => svg('rect', { x: column * 16 + 0.5, y: row * 9 + 0.5, width: 16, height: 9, fill: rowFill(row), stroke: lines, 'stroke-width': 0.75 })));
  return svg('svg', { viewBox: '0 0 49 37', width: 56, height: 42 }, ...parts);
}
