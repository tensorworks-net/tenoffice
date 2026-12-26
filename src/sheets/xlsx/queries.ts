// Tables that a query fills. Excel 2021 does not open a file unless such a table, the part about its query and a name that the query has in the
// workbook agree: each column has a field, in the same order; those that the query does not fill say so, and are counted at both ends; and the
// name is of the sheet and stands for the header and the data of the others. Editing changes the table alone, so the rest follows it here.
import { attribute, child, elements, isElement, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import type { DefinedName, Sheet, SheetTable, Workbook } from '../model.ts';
import { areaName, areaOf, parseRange } from '../refs.ts';
import { parseExtra } from './extra.ts';
import { escapeInline, isYes, unescape } from './fields.ts';
import { columnIds } from './tables.ts';

export interface QueryParts {
  of(table: string): XmlElement | undefined; // of the table with this id
  put(table: string, query: XmlElement): void;
  drop(table: string): void;
}

export function withQueries(workbook: Workbook, parts: QueryParts): Workbook {
  const names = [...workbook.names];
  let any = false;
  const sheets = workbook.sheets.map((sheet) => {
    if (!sheet.tables?.some(isFilled)) return sheet;
    any = true;
    return { ...sheet, tables: sheet.tables.map((table) => (isFilled(table) ? follow(sheet, table, parts, names) : table)) };
  });
  return any ? { ...workbook, sheets, names } : workbook;
}

const isFilled = ({ extra }: SheetTable): boolean => extra?.includes('tableType="queryTable"') === true;

function follow(sheet: Sheet, table: SheetTable, parts: QueryParts, names: DefinedName[]): SheetTable {
  const kept = child(parseExtra(table.extra), 'x:table')!, ofColumns = [...elements(child(kept, 'x:tableColumns'), 'x:tableColumn')];
  const known = new Map(ofColumns.map((column) => [unescape(attribute(column, 'name') ?? ''), column]));
  const query = parts.of(table.id), refresh = child(query, 'x:queryTableRefresh'), old = [...elements(child(refresh, 'x:queryTableFields'), 'x:queryTableField')];
  const ids = columnIds(table), left = new Map(old.map((field) => [attribute(field, 'id'), field]));
  let next = Math.max(Number(attribute(refresh, 'nextId') ?? 1), ...old.map((field) => Number(attribute(field, 'id')) + 1));
  const fields = table.columns.map(({ name, formula }, i): XmlElement => {
    const id = attribute(known.get(name), 'queryTableFieldId'), own = left.get(id);
    left.delete(id);
    return own
      ? { ...own, attributes: { ...own.attributes, tableColumnId: String(ids[i]) } }
      : xml('x:queryTableField', { id: next++, dataBound: '0', fillFormulas: formula === undefined ? undefined : '1', tableColumnId: ids[i] });
  });
  const first = fields.findIndex(isBound), last = fields.findLastIndex(isBound), range = parseRange(table.range);
  if (!query || !refresh || first < 0 || !range) {
    parts.drop(table.id);
    return { ...table, extra: extraOf(kept, table, (i) => known.get(table.columns[i]!.name), ['tableType', 'connectionId'], ['queryTableFieldId']) };
  }

  const gone = [...left.values()].filter((field) => isBound(field) && attribute(field, 'name') !== undefined);
  const { unboundColumnsLeft: _, unboundColumnsRight: _right, ...settings } = refresh.attributes;
  const ends = { unboundColumnsLeft: first || undefined, unboundColumnsRight: fields.length - 1 - last || undefined };
  const deleted = [
    ...elements(child(refresh, 'x:queryTableDeletedFields'), 'x:deletedField'), ...gone.map((field) => xml('x:deletedField', { name: attribute(field, 'name') })),
  ];
  const now = xml('x:queryTableRefresh', { ...settings, nextId: next, ...ends },
    xml('x:queryTableFields', { count: fields.length }, fields),
    deleted.length > 0 && xml('x:queryTableDeletedFields', { count: deleted.length }, deleted),
    refresh.children.filter((node) => isElement(node) && node.name !== 'x:queryTableFields' && node.name !== 'x:queryTableDeletedFields'));
  if (left.size || fields.length !== old.length || fields.some((field, i) => serialize(field) !== serialize(old[i]!)))
    parts.put(table.id, { ...query, children: query.children.map((node) => (node === refresh ? now : node)) });

  const { top, bottom, left: start } = range, area = { top, bottom: bottom - Number(table.totals ?? false), left: start + first, right: start + last };
  const formula = areaName(areaOf(area, true, { sheet: sheet.name })), name = unescape(attribute(query, 'name') ?? '').replaceAll(' ', '_');
  const at = names.findIndex((one) => one.sheet === sheet.id && one.name.toLowerCase() === name.toLowerCase());
  if (at < 0) names.push({ name, formula, sheet: sheet.id, hidden: true });
  else names[at] = { ...names[at]!, formula };
  const column = (i: number): XmlElement => {
    const one = known.get(table.columns[i]!.name);
    return { ...one ?? xml('x:tableColumn'), attributes: { uniqueName: String(ids[i]), ...one?.attributes, queryTableFieldId: attribute(fields[i]!, 'id')! } };
  };
  return { ...table, extra: extraOf(kept, table, column) };
}

const isBound = (field: XmlElement): boolean => attribute(field, 'dataBound') === undefined || isYes(attribute(field, 'dataBound')!);
const without = ({ attributes, ...element }: XmlElement, names: readonly string[]): XmlElement =>
  ({ ...element, attributes: Object.fromEntries(Object.entries(attributes).filter(([name]) => !names.includes(name))) });

// What a table keeps beside the model, with these columns and without some of its attributes and theirs.
function extraOf(
  kept: XmlElement, table: SheetTable, column: (i: number) => XmlElement | undefined, less: readonly string[] = [], lessOfColumns: readonly string[] = [],
): string {
  const ids = columnIds(table), columns = table.columns.map(({ name }, i): XmlElement => {
    const one = without(column(i) ?? xml('x:tableColumn'), lessOfColumns);
    return { ...one, attributes: { ...one.attributes, name: escapeInline(name), id: String(ids[i]) } };
  });
  const others = kept.children.filter((node) => !isElement(node) || node.name !== 'x:tableColumns');
  return serialize(without({ ...kept, children: [...others, xml('x:tableColumns', null, columns)] }, less));
}
