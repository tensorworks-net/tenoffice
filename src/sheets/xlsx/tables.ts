// Tables: a part of its own for each, /xl/tables/table1.xml.
import { attribute, child, elements, textContent, xml, type XmlElement } from '../../core/package/xml.ts';
import type { CellFormat, SheetTable } from '../model.ts';
import { keepText, leftover, mergeExtra, parseExtra, sorted } from './extra.ts';
import {
  attributesOf, escape, escapeInline, flag, isYes, plain, readFields, refs, text, unescape, unless, writeFields, type Codec,
  type Fields,
} from './fields.ts';
import { readFilter, readSort, writeFilter, writeRowSort, type Differentials } from './filters.ts';
import { readFormula, writeReadable } from './formula.ts';

type Column = SheetTable['columns'][number];

const TABLE: Fields<SheetTable> = {
  range: ['ref', refs],
  comment: ['comment', text],
  header: ['headerRowCount', { read: (value) => (value === '0' ? false : undefined), write: (has) => (has ? undefined : '0') }],
  totals: [
    'totalsRowCount',
    { read: (value) => (Number(value) > 0 ? true : undefined), write: (has) => (has ? '1' : undefined) },
  ],
};
const COLUMN: Fields<Column> = {
  name: ['name', text],
  totalsFunction: ['totalsRowFunction', unless(plain, 'none')],
  totalsLabel: ['totalsRowLabel', text],
};
const FORMATS = { header: 'headerRowDxfId', data: 'dataDxfId', totals: 'totalsRowDxfId' } as const;
const STYLE: Fields<NonNullable<SheetTable['style']>> = {
  name: ['name', text],
  firstColumn: ['showFirstColumn', flag],
  lastColumn: ['showLastColumn', flag],
  rowStripes: ['showRowStripes', flag],
  columnStripes: ['showColumnStripes', flag],
};
const always: Codec<boolean> = { read: isYes, write: (value) => (value ? '1' : '0') };
const STYLE_OUT: typeof STYLE = {
  ...STYLE,
  firstColumn: ['showFirstColumn', always],
  lastColumn: ['showLastColumn', always],
  rowStripes: ['showRowStripes', always],
  columnStripes: ['showColumnStripes', always],
};

export function readTable(root: XmlElement, id: string, differentials: Differentials): SheetTable {
  const formula = (element: XmlElement | undefined): string | undefined =>
    readFormula(unescape(textContent(element))) || undefined;
  const list = [...elements(child(root, 'x:tableColumns'), 'x:tableColumn')];
  const columns = list.map((element): Column => {
    const own = formula(child(element, 'x:calculatedColumnFormula')), totals = formula(child(element, 'x:totalsRowFormula'));
    const formats = Object.entries(FORMATS).flatMap(([part, name]) => {
      const number = attribute(element, name), format = number === undefined ? undefined : differentials[Number(number)];
      return format ? [[part, format]] : [];
    });
    return {
      name: '',
      ...readFields(element, COLUMN),
      ...(own && { formula: own }),
      ...(totals && { totalsFormula: totals }),
      ...(formats.length && { formats: Object.fromEntries(formats) as Column['formats'] & object }),
    };
  });
  const filter = readFilter(root, differentials), sort = readSort(root, differentials), style = child(root, 'x:tableStyleInfo');
  return {
    id,
    name: unescape(attribute(root, 'displayName') ?? attribute(root, 'name') ?? `Table${id}`),
    range: '',
    ...readFields(root, TABLE),
    columns,
    ...(filter && { filter }),
    ...(sort && { sort }),
    ...(style && { style: readFields(style, STYLE) }),
    ...keepText(leftoverOf(root, list)),
  };
}

// The rest of a column is found again by the column's name.
function leftoverOf(root: XmlElement, columns: readonly XmlElement[]): XmlElement | undefined {
  const { name, displayName } = root.attributes;
  const rest = leftover(
    { ...root, attributes: { ...root.attributes, ...(name === displayName && { name: '' }) } },
    {
      attributes: ['id', 'displayName', ...(name === displayName ? ['name'] : []), ...attributesOf(TABLE)],
      children: { 'x:autoFilter': true, 'x:sortState': true, 'x:tableColumns': true, 'x:tableStyleInfo': true },
    },
  );
  const isCounted = columns.every((column, i) => Number(attribute(column, 'id')) === i + 1);
  const ofColumns = columns.flatMap((column) => {
    const left = leftover(column, {
      attributes: [...attributesOf(COLUMN), ...Object.values(FORMATS), 'id'],
      children: { 'x:calculatedColumnFormula': true, 'x:totalsRowFormula': true },
    });
    if (!left && isCounted) return [];
    const { id = '', name = '' } = column.attributes; // a query refers to its columns by their ids
    return [
      {
        name: column.name,
        attributes: { name: escapeInline(unescape(name)), ...(!isCounted && { id }), ...left?.attributes },
        children: left?.children ?? [],
      },
    ];
  });
  if (!ofColumns.length) return rest;
  return {
    name: root.name,
    attributes: rest?.attributes ?? {},
    children: [...(rest?.children ?? []), xml('x:tableColumns', null, ofColumns)],
  };
}

// The columns can be reordered or have others inserted before them. Match their
// saved properties and query ids by the same decoded names, once per table.
export function savedColumns(table: XmlElement | undefined): ReadonlyMap<string, XmlElement> {
  const saved = new Map<string, XmlElement>();
  for (const column of elements(child(table, 'x:tableColumns'), 'x:tableColumn'))
    saved.set(unescape(column.attributes.name ?? ''), column);
  return saved;
}

// The numbers that queries and slicers know the columns by. New columns get those that are free.
export function columnIds(table: SheetTable, saved = savedColumns(child(parseExtra(table.extra), 'x:table'))): readonly number[] {
  const used = new Set<number>();
  for (const column of saved.values()) used.add(Number(column.attributes.id ?? 0));
  let free = 0;
  return table.columns.map(({ name }) => {
    const own = Number(saved.get(name)?.attributes.id ?? 0);
    if (own) return own;
    do free++; while (used.has(free));
    return free;
  });
}

// `extra` is that of the table, parsed.
export function writeTable(
  table: SheetTable, id: number,
  differential: (format: CellFormat) => number,
  extra?: XmlElement,
  tables?: ReadonlySet<string>, // the names of all, see `tableNames`
): XmlElement {
  const place = { table: table.name, tables }, kept = child(extra, 'x:table'), saved = savedColumns(kept);
  const ids = columnIds(table, saved);
  const columns = table.columns.map((column, i) => {
    const { name, formula, totalsFormula, formats = {} } = column, rest = saved.get(name);
    const numbers = Object.entries(FORMATS).map(([part, attributeName]) => {
      const format = formats[part as keyof typeof FORMATS];
      return [attributeName, format && differential(format)];
    });
    const element = xml(
      'x:tableColumn',
      { id: ids[i], ...writeFields(column, COLUMN), ...Object.fromEntries(numbers) },
      formula !== undefined && xml('x:calculatedColumnFormula', null, escape(writeReadable(formula, place))),
      totalsFormula !== undefined && xml('x:totalsRowFormula', null, escape(writeReadable(totalsFormula, place))),
    );
    return rest ? mergeExtra(element, { name: 'extra', attributes: {}, children: [rest] }) : element;
  });
  const element = sorted(
    xml(
      'x:table',
      { id, name: escapeInline(table.name), displayName: escapeInline(table.name), ...writeFields(table, TABLE) },
      writeFilter(table.filter, differential),
      writeRowSort(table.sort, differential),
      xml('x:tableColumns', { count: columns.length }, columns),
      table.style && xml('x:tableStyleInfo', writeFields(table.style, STYLE_OUT)),
    ),
  );
  if (!kept) return element;
  // A name that differs from what is shown. And Excel, which says of each table that it never had totals, does not open one that has them and says so.
  const attributes: Record<string, string> = { ...kept.attributes }, name = attributes.name ?? element.attributes['name']!;
  delete attributes.name;
  if (table.totals) delete attributes.totalsRowShown;
  return mergeExtra(
    { ...element, attributes: { ...element.attributes, name } },
    {
      name: 'extra',
      attributes: {},
      children: [
        {
          ...kept,
          attributes,
          children: kept.children.filter(
            (node) => typeof node !== 'object' || !('name' in node) || node.name !== 'x:tableColumns',
          ),
        },
      ],
    },
  );
}
