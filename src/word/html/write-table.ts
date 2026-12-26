// Tables. Word has cells that go on from above in every row, HTML only the first of them, with how far down it goes.
import { html } from '../../core/html/write.ts';
import type { XmlElement, XmlNode } from '../../core/package/xml.ts';
import type { RichText } from '../../core/text/text.ts';
import type { CellProps, Table } from '../model.ts';
import { resolveTable, shadingColor, type Place, type TextLabels } from '../resolve/index.ts';
import { toHex } from '../../core/color.ts';
import type { Page } from './write.ts';
import { cellBorders, points, sides, written, type Css } from './write-look.ts';

export interface CellText {
  readonly css: Css;                       // for the cell, from its text
  readonly nodes: readonly XmlNode[];
  readonly align?: string;                 // where there is no CSS
}
export type WriteCell = (content: RichText, place: Place, labels: TextLabels | undefined, isHeader: boolean) => CellText;

const VERTICAL: Readonly<Record<string, string>> = { top: 'top', center: 'middle', bottom: 'bottom', justify: 'middle' };

export function writeTable(page: Page, table: Table, place: Place, labels: readonly (readonly (TextLabels | undefined)[])[] | undefined, write: WriteCell): XmlElement {
  const { document, colors, isPlain } = page, { props, rows } = resolveTable(document, table, place), isRtl = props.rtl ?? false, count = table.columns.length;
  const starts = table.rows.map((row) => { let at = row.props.columnsBefore ?? 0; return row.cells.map(({ props: { span = 1 } }) => { const from = at; at += span; return from; }); });
  const rowsOf = (r: number, from: number): number => { // how many rows a cell covers
    let to = r + 1;
    for (; to < table.rows.length; to++) { const c = starts[to]!.indexOf(from); if (c < 0 || table.rows[to]!.cells[c]!.props.merge !== 'continue') break; }
    return to - r;
  };
  const attributes = (values: Readonly<Record<string, string | false | undefined>>, css: Css): Record<string, string> => {
    const said = Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    return { ...said, ...(!isPlain && Object.keys(css).length && { style: written(css) }) };
  };

  const made = table.rows.map((row, r) => {
    const { props: rowProps, cells } = rows[r]!, isHeader = rowProps.header === true, { height } = rowProps, gap = (columns: number): XmlElement[] => (columns > 0 ? [html('td', columns > 1 ? { colspan: String(columns) } : null)] : []);
    const elements = row.cells.flatMap((cell, c): XmlElement[] => {
      const { props: own, place } = cells[c]!;
      if (cell.props.merge === 'continue' && goesOn(starts, table, r, starts[r]![c]!)) return [];
      const from = starts[r]![c]!, span = cell.props.span ?? 1, covered = cell.props.merge === 'start' ? rowsOf(r, from) : 1, { css, nodes, align } = write(cell.content, place, labels?.[r]?.[c], isHeader);
      return [html(isHeader ? 'th' : 'td', attributes({ colspan: span > 1 && String(span), rowspan: covered > 1 && String(covered), align, scope: isHeader && (span > 1 ? 'colgroup' : 'col') }, { ...cellCss(own, isRtl, page), ...css }), nodes)];
    });
    return { isHeader, element: html('tr', attributes({}, { ...(height && { height: points(height.points) }), ...(rowProps.cantSplit && { 'break-inside': 'avoid' }) }), gap(row.props.columnsBefore ?? 0), elements, gap(row.props.columnsAfter ?? 0)) };
  });

  // Only the rows at the top are the table's head.
  const first = made.findIndex(({ isHeader }) => !isHeader), headers = first < 0 ? 0 : first, elements = made.map(({ element }) => element);
  const { align, indent = 0, cellSpacing = 0, width, layout } = props, shading = shadingColor(props.shading, colors), total = table.columns.reduce((sum, each) => sum + each, 0);
  const css: Css = {
    'border-collapse': cellSpacing ? 'separate' : 'collapse', ...(cellSpacing && { 'border-spacing': points(cellSpacing * 2) }), ...(cellSpacing && props.borders && cellBorders(props.borders, isRtl, colors)),
    ...(typeof width === 'object' ? { width: `${Math.round(width.percent * 1000) / 10}%` } : total > 0 && { width: points(typeof width === 'number' && width > 0 ? width : total) }), ...(layout === 'fixed' && { 'table-layout': 'fixed' }),
    ...(align === 'center' ? { margin: '0 auto' } : align === 'end' ? { [isRtl ? 'margin-right' : 'margin-left']: 'auto' } : indent && { [isRtl ? 'margin-right' : 'margin-left']: points(indent) }), ...(shading && { 'background-color': `#${toHex(shading).toLowerCase()}` }),
  };
  return html(
    'table', attributes({ ...page.named(table.props.style), dir: isRtl && 'rtl', 'aria-label': props.title || undefined, summary: props.description || undefined }, css),
    !isPlain && count && total > 0 ? html('colgroup', null, table.columns.map((width) => html('col', { style: `width:${points(width)}` }))) : undefined,
    headers ? html('thead', null, elements.slice(0, headers)) : undefined, html('tbody', null, elements.slice(headers)),
  );
}

// Whether there is a cell above that a cell goes on from.
function goesOn(starts: readonly (readonly number[])[], table: Table, row: number, from: number): boolean {
  const c = starts[row - 1]?.indexOf(from) ?? -1;
  return c >= 0 && table.rows[row - 1]!.cells[c]!.props.merge !== undefined;
}

function cellCss({ borders, margins, shading, verticalAlign, noWrap, direction }: CellProps, isRtl: boolean, { colors }: Page): Css {
  const fill = shadingColor(shading, colors), { top = 0, bottom = 0, start = 0, end = 0 } = margins ?? {};
  return {
    ...(borders && cellBorders(borders, isRtl, colors)), ...sides('padding', [points(top), points(isRtl ? start : end), points(bottom), points(isRtl ? end : start)]), ...(fill && { 'background-color': `#${toHex(fill).toLowerCase()}` }),
    'vertical-align': VERTICAL[verticalAlign ?? 'top']!, ...(noWrap && { 'white-space': 'nowrap' }), ...(direction && direction !== 'horizontal' && direction !== 'horizontalRotated' && { 'writing-mode': direction === 'up' ? 'sideways-lr' : 'vertical-rl' }),
  };
}
