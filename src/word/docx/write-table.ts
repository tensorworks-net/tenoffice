// Tables: w:tbl (§17.4).
import { fromTwips } from '../../core/units.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { Controls, ControlStart, Table } from '../model.ts';
import { withShortRows } from '../table-rows.ts';
import type { WriteContext } from './context.ts';
import { writeControl } from './controls.ts';
import { writeCellProps, writeRowProps, writeTableProps } from './table-props.ts';
import type { TextWriter } from './write-text.ts';

const gridColumns = (columns: readonly number[]) => columns.map((width) => xml('w:gridCol', { 'w:w': Math.max(0, fromTwips(width)) }));

export function writeTable(table: Table, writer: TextWriter): XmlElement | undefined {
  const { props, columns, previousColumns, rows } = withShortRows(table);
  const { context } = writer, filled = rows.filter(({ cells }) => cells.length);
  if (!filled.length) return undefined;
  return xml('w:tbl', null,
    writeTableProps(props, context) ?? xml('w:tblPr'),
    xml('w:tblGrid', null, gridColumns(columns),
      previousColumns && xml('w:tblGridChange', { 'w:id': context.nextId() }, xml('w:tblGrid', null, gridColumns(previousColumns)))),
    within(filled, context, (row) => xml('w:tr', null,
      row.props.exceptions && writeTableProps(row.props.exceptions, context, 'w:tblPrEx'),
      writeRowProps(row.props, context),
      within(row.cells, context, (cell) => xml('w:tc', null, writeCellProps(cell.props, context), writer.text(cell.content))))));
}

// Rows or cells with the controls around them. Those that are never ended end with the last one.
function within<T extends { props: { controls?: Controls } }>(parts: readonly T[], context: WriteContext, write: (part: T) => XmlElement): XmlElement[] {
  const result: XmlElement[] = [], open: { readonly control: ControlStart; readonly content: XmlElement[] }[] = [];
  const close = (): void => {
    const { control, content } = open.pop()!;
    (open.at(-1)?.content ?? result).push(writeControl(control, content, context));
  };
  for (const part of parts) {
    const { controls } = part.props;
    for (const control of controls?.start ?? []) open.push({ control, content: [] });
    (open.at(-1)?.content ?? result).push(write(part));
    for (let i = Math.min(controls?.end ?? 0, open.length); i > 0; i--) close();
  }
  while (open.length) close();
  return result;
}
