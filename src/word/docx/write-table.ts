// Tables: w:tbl (§17.4).
import { fromTwips } from '../../core/units.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { Controls, ControlStart, Table } from '../model.ts';
import { withShortRows } from '../table-rows.ts';
import type { WriteContext } from './context.ts';
import { writeControl } from './controls.ts';
import { writeCellProps, writeRowProps, writeTableProps } from './table-props.ts';
import type { TextWriter } from './write-text.ts';

export function writeTable(table: Table, writer: TextWriter): XmlElement | undefined {
  const { props, columns, rows } = withShortRows(table);
  const { context } = writer, filled = rows.filter(({ cells }) => cells.length);
  if (!filled.length) return undefined;
  return xml('w:tbl', null,
    writeTableProps(props, context) ?? xml('w:tblPr'),
    xml('w:tblGrid', null, columns.map((width) => xml('w:gridCol', { 'w:w': Math.max(0, fromTwips(width)) }))),
    within(filled.map((row) => [row.props.controls, xml('w:tr', null,
      row.props.exceptions && writeTableProps(row.props.exceptions, context, 'w:tblPrEx'),
      writeRowProps(row.props, context),
      within(row.cells.map((cell) => [cell.props.controls, xml('w:tc', null, writeCellProps(cell.props, context), writer.text(cell.content))]), context))]), context));
}

// Rows or cells with the controls around them. Those that are never ended end with the last one.
function within(parts: readonly (readonly [Controls | undefined, XmlElement])[], context: WriteContext): XmlElement[] {
  const result: XmlElement[] = [], open: { readonly control: ControlStart; readonly content: XmlElement[] }[] = [];
  const close = (): void => {
    const { control, content } = open.pop()!;
    (open.at(-1)?.content ?? result).push(writeControl(control, content, context));
  };
  for (const [controls, part] of parts) {
    for (const control of controls?.start ?? []) open.push({ control, content: [] });
    (open.at(-1)?.content ?? result).push(part);
    for (let i = Math.min(controls?.end ?? 0, open.length); i > 0; i--) close();
  }
  while (open.length) close();
  return result;
}
