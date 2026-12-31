// Tables: w:tbl (§17.4). Content controls and markers may stand around and between the rows and cells: the first are noted
// with the rows and cells, the others go into the next cell.
import { child, elements, type XmlElement } from '../../core/package/xml.ts';
import { isEmpty, type Inline } from '../../core/text/text.ts';
import type { CellProps, Controls, ControlStart, Table, TableCell, TableRow } from '../model.ts';
import { withLastBorder } from '../table-rows.ts';
import { chooseContent } from './alternates.ts';
import { single } from './codec.ts';
import { isControl, readControl } from './controls.ts';
import { Flow } from './flow.ts';
import type { TextReader } from './read-text.ts';
import { readCellProps, readRowProps, readTableProps } from './table-props.ts';
import { measure } from './values.ts';

interface Part { readonly props: { readonly controls?: Controls } }

const widths = (grid: XmlElement | undefined) => [...elements(grid, 'w:gridCol')].map(({ attributes }) => Math.max(0, measure(attributes['w:w']) ?? 0));

export function readTable(element: XmlElement, reader: TextReader): { readonly table?: Table; readonly waiting: readonly Inline[] } {
  const { context, flow } = reader, between = new Flow();
  reader.flow = between;
  const rows = partsOf<TableRow>(element, 'w:tr', reader, (row) => {
    const cells: TableCell[] = [];
    for (const cell of partsOf<TableCell>(row, 'w:tc', reader, (inner) => {
      const props = single(inner, 'w:tcPr');
      return { props: { ...readCellProps(props, context), ...mergedOf(props) }, content: reader.text(inner, flow.cell(between.take())) };
    })) {
      // Cells that were merged with the one before them are part of it here.
      const { merged, ...props } = cell.props as CellProps & { merged?: boolean }, last = cells.at(-1);
      if (merged && last) cells[cells.length - 1] = { ...last, props: { ...withLastBorder(last.props, props), span: (last.props.span ?? 1) + (props.span ?? 1) } };
      else cells.push(merged === undefined ? cell : { ...cell, props });
    }
    if (!cells.length) return undefined;
    const exceptions = readTableProps(single(row, 'w:tblPrEx'), context);
    return { props: { ...readRowProps(single(row, 'w:trPr'), context), ...(!isEmpty(exceptions) && { exceptions }) }, cells };
  });
  reader.flow = flow;
  if (!rows.length) return { waiting: between.take() };
  const grid = child(element, 'w:tblGrid'), columns = widths(grid), previous = child(grid, 'w:tblGridChange', 'w:tblGrid');
  return {
    table: {
      type: 'table', block: true, props: readTableProps(single(element, 'w:tblPr'), context, reader.inlineTables),
      columns: columns.length ? columns : columnsOf(rows), ...(previous && { previousColumns: widths(previous) }), rows,
    },
    waiting: between.take(),
  };
}

// Cells merged the old way, with each still there: w:hMerge.
function mergedOf(props: XmlElement | undefined): { merged?: boolean } {
  const merge = child(props, 'w:hMerge');
  return merge && merge.attributes['w:val'] !== 'restart' ? { merged: true } : {};
}

const PROPERTIES: ReadonlySet<string> = new Set(['w:tblPr', 'w:tblGrid', 'w:tblPrEx', 'w:trPr']);

// The rows of a table or the cells of a row, with the controls around them.
function partsOf<P extends Part>(container: XmlElement, name: string, reader: TextReader, read: (element: XmlElement) => P | undefined): P[] {
  const parts: P[] = [];
  let starts: ControlStart[] = [];
  const visit = (inside: XmlElement | undefined): void => {
    for (const element of elements(inside)) {
      if (element.name === name) {
        const part = read(element);
        if (!part) continue;
        parts.push(starts.length ? { ...part, props: { ...part.props, controls: { start: starts } } } : part);
        starts = [];
      } else if (isControl(element.name)) {
        const before = parts.length, { control, content } = readControl(element, reader.context);
        starts.push(control);
        visit(content ?? element);
        if (parts.length === before) starts.pop(); // around nothing
        else {
          const last = parts.at(-1)!, { controls } = last.props;
          parts[parts.length - 1] = { ...last, props: { ...last.props, controls: { ...controls, end: (controls?.end ?? 0) + 1 } } };
        }
      } else if (element.name === 'mc:AlternateContent') visit(chooseContent(element).content);
      else if (!reader.marker(element) && !PROPERTIES.has(element.name) && element.name.startsWith('w:')) visit(element); // w:ins, or one that Word does not know either
    }
  };
  visit(container);
  return parts;
}

// For a table without a grid: the widths of the row with the most columns.
function columnsOf(rows: readonly TableRow[]): number[] {
  let best: number[] = [];
  for (const { props, cells } of rows) {
    const columns: number[] = Array.from({ length: props.columnsBefore ?? 0 }, () => 0);
    for (const { props: { span = 1, width } } of cells) for (let i = 0; i < span; i++) columns.push(typeof width === 'number' ? width / span : 0);
    if (columns.length > best.length) best = columns;
  }
  return best;
}

