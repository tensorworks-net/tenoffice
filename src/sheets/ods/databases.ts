// Database ranges (§9.4.15): the filter of a sheet, tables, and ranges that have a name for other uses. Their filters and
// the order they were sorted in.
import type { Color } from '../../core/color.ts';
import { entryOf } from '../../core/entries.ts';
import { parseAddress } from '../../core/odf/addresses.ts';
import { color, integer } from '../../core/odf/values.ts';
import { child, elements, isElement, serialize, xml, type XmlElement } from '../../core/package/xml.ts';
import { parseKept } from '../../core/odf/kept.ts';
import { internFormat } from '../format.ts';
import type { CellRange } from '../grid.ts';
import type { AutoFilter, Comparison, DefinedName, FilterColumn, Sheet, SheetTable, SortState } from '../model.ts';
import { areaName, areaOf, intersection, parseRange, rangeName } from '../refs.ts';
import { addressOf, COMPARISONS } from './conditions.ts';
import { hasButtons } from './losses.ts';

type Of<T extends FilterColumn['type']> = Extract<FilterColumn, { readonly type: T }>;

const ANONYMOUS = /^__Anonymous_/;

// ---- filters ----

interface Found { readonly field: number; readonly operator: string; readonly value: string; readonly items: readonly string[]; readonly kind: string; readonly and: boolean }

const TOPS: Readonly<Record<string, Omit<Of<'top'>, 'type' | 'count'>>> = { 'top values': {}, 'bottom values': { bottom: true }, 'top percent': { percent: true }, 'bottom percent': { percent: true, bottom: true } };
// Comparisons with a part of the text, as wildcards say them
const PARTS: Readonly<Record<string, readonly [before: string, after: string, operator: Comparison]>> = {
  begins: ['', '*', 'equal'], contains: ['*', '*', 'equal'], ends: ['*', '', 'equal'], '!begins': ['', '*', 'notEqual'], '!contains': ['*', '*', 'notEqual'], '!ends': ['*', '', 'notEqual'], match: ['', '', 'equal'], '!match': ['', '', 'notEqual'],
};

// 'A.*C' as 'A*C' and back. Expressions that say more than wildcards can stay as they are.
const asWildcards = (expression: string): string => (/^\^?(?:\\.|\.\*|[^\\*+?()[\]{}|^$])*\$?$/.test(expression)
  ? expression.replace(/^\^|(?<!\\)\$$/g, '').replace(/\\(.)|\.\*|\.|~/g, (piece, own?: string) => (own !== undefined ? own.replace(/[*?~]/, '~$&') : piece === '.*' ? '*' : piece === '.' ? '?' : '~~')) : expression);
const asExpression = (wildcards: string): string => wildcards.replace(/~([*?~])|[*?]|[\\.+()[\]{}|^$]/g, (piece, own?: string) => (own !== undefined ? (own === '~' ? '~' : `\\${own}`) : piece === '*' ? '.*' : piece === '?' ? '.' : `\\${piece}`));

function conditionsIn(element: XmlElement | undefined, and = true): Found[] {
  return [...elements(element)].flatMap((inner): Found[] => {
    if (inner.name === 'table:filter-and' || inner.name === 'table:filter-or') return conditionsIn(inner, inner.name === 'table:filter-and');
    if (inner.name !== 'table:filter-condition') return [];
    const { 'table:field-number': field, 'table:operator': operator = '=', 'table:value': value = '', 'loext:data-type': own, 'table:data-type': kind = own ?? 'text' } = inner.attributes;
    return [{ field: integer(field) ?? 0, operator, value, items: [...elements(inner, 'table:filter-set-item')].map((item) => item.attributes['table:value'] ?? ''), kind: own ?? kind, and }];
  });
}

function columnOf(found: readonly Found[]): FilterColumn {
  const [first] = found, top = entryOf(TOPS, first!.operator);
  if (top) return { type: 'top', count: Number(first!.value) || 10, ...top };
  if (first!.kind === 'background-color' || first!.kind === 'text-color') {
    const shown = color(first!.items[0] ?? first!.value), isText = first!.kind === 'text-color';
    return { type: 'color', ...(shown && { format: internFormat(isText ? { font: { color: shown } } : { fill: { type: 'pattern', pattern: 'solid', color: shown } }) }), ...(isText && { cellColor: false }) };
  }
  if (found.every(({ operator, and }) => operator === 'empty' || (operator === '=' && (!and || found.length === 1)))) {
    const values = found.flatMap(({ operator, items, value }) => (operator === 'empty' ? [''] : items.length ? items : [value]));
    return { type: 'values', values: values.filter(Boolean), ...(values.includes('') && { blanks: true }) };
  }
  const conditions = found.map(({ operator, value }) => {
    const [before = '', after = '', comparison] = entryOf(PARTS, operator) ?? [];
    return { operator: operator === '!empty' ? 'notEqual' as const : operator === 'empty' ? 'equal' as const : comparison ?? COMPARISONS.read(operator) ?? 'equal', value: /empty$/.test(operator) ? '' : operator.endsWith('match') ? asWildcards(value) : before + value + after };
  });
  return { type: 'custom', ...(conditions.length > 1 && first!.and && { and: true }), conditions };
}

function readSort(element: XmlElement | undefined, range: CellRange, hasHeader: boolean, byColumn: boolean): SortState | undefined {
  const keys = [...elements(element, 'table:sort-by')].flatMap(({ attributes }) => {
    const field = integer(attributes['table:field-number']) ?? 0;
    const at = byColumn ? { ...range, top: range.top + field, bottom: range.top + field } : { ...range, left: range.left + field, right: range.left + field, top: range.top + (hasHeader ? 1 : 0) };
    return at.top <= at.bottom && at.left <= range.right ? [{ range: rangeName(at), ...(attributes['table:order'] === 'descending' && { descending: true }) }] : [];
  });
  if (!element || !keys.length) return undefined;
  const data = byColumn ? { ...range, left: range.left + (hasHeader ? 1 : 0) } : { ...range, top: range.top + (hasHeader ? 1 : 0) };
  return { range: rangeName(data), ...(element.attributes['table:case-sensitive'] === 'true' && { caseSensitive: true }), ...(byColumn && { byColumn }), keys };
}

function readFilter(element: XmlElement, range: CellRange, hasHeader: boolean): AutoFilter {
  const byField = Map.groupBy(conditionsIn(child(element, 'table:filter')).filter(({ field }) => field >= 0 && field <= range.right - range.left), ({ field }) => field);
  const sort = readSort(child(element, 'table:sort'), range, hasHeader, false);
  return { range: rangeName(range), ...(byField.size && { columns: Object.fromEntries([...byField].map(([field, found]) => [field, columnOf(found)])) }), ...(sort && { sort }) };
}

// ---- reading ----

export interface Databases {
  readonly sheets: ReadonlyMap<string, Pick<Sheet, 'filter' | 'sort' | 'tables'>>; // by name
  readonly names: readonly DefinedName[];
}

// What of the element the model has. The rest is kept with the table.
const KNOWN: ReadonlySet<string> = new Set(['table:name', 'table:target-range-address', 'table:display-filter-buttons', 'table:contains-header', 'table:orientation', 'table:contains-footer', 'calcext:contains-footer']);

function rest(element: XmlElement): { readonly extra?: string } {
  const attributes = Object.fromEntries(Object.entries(element.attributes).filter(([name]) => !KNOWN.has(name))), children = element.children.filter((node) => isElement(node) && node.name !== 'table:filter' && node.name !== 'table:sort');
  return Object.keys(attributes).length || children.length ? { extra: serialize({ name: element.name, attributes, children }) } : {};
}

const PLAIN_NAME = /^(?![A-Za-z]{1,3}\d+$|[Rr]\d*(?:[Cc]\d*)?$|[Cc]\d*$)[\p{L}_\\][\p{L}\p{N}_.\\]*$/u;

// What a name of cells can be. Where it is to be written again its own is in `extra`.
const asName = (name: string): string => (PLAIN_NAME.test(name) ? name : `_${name.replace(/[^\p{L}\p{N}_.\\]/gu, '_')}`);

export function readDatabases(parent: XmlElement | undefined, sheets: readonly Pick<Sheet, 'name' | 'grid'>[], text: (sheet: string, row: number, column: number) => string): Databases {
  const result = new Map<string, { filter?: AutoFilter; sort?: SortState; tables?: SheetTable[] }>(), names: DefinedName[] = [];
  let count = 0;
  for (const element of elements(parent, 'table:database-range')) {
    const { attributes } = element, name = attributes['table:name'] ?? '', place = parseAddress(attributes['table:target-range-address']), range = place && parseRange(place.cells.replaceAll('$', ''));
    if (!range || place.sheet === undefined || !sheets.some((sheet) => sheet.name === place.sheet)) continue;
    let own = result.get(place.sheet);
    if (!own) result.set(place.sheet, (own = {}));
    const shows = attributes['table:display-filter-buttons'] === 'true', hasHeader = attributes['table:contains-header'] !== 'false';
    const filter = readFilter(element, range, hasHeader);
    if (!name || ANONYMOUS.test(name)) {
      if ((shows || filter.columns) && !own.filter) own.filter = filter;
      else {
        const sort = readSort(child(element, 'table:sort'), range, hasHeader, false);
        if (sort) own.sort ??= sort;
      }
      continue;
    }
    const headers = Array.from({ length: Math.min(range.right - range.left + 1, 1000) }, (_, i) => text(place.sheet!, range.top, range.left + i)), hasTotals = (attributes['table:contains-footer'] ?? attributes['calcext:contains-footer']) === 'true';
    const isTable = PLAIN_NAME.test(name) && range.bottom - range.top >= (hasHeader ? 1 : 0) + (hasTotals ? 1 : 0) && range.right - range.left < 1000 && !own.tables?.some((other) => intersection(parseRange(other.range)!, range))
      && (!hasHeader || (headers.every(Boolean) && new Set(headers.map((header) => header.toLowerCase())).size === headers.length));
    if (isTable) {
      const { sort, ...plain } = filter;
      (own.tables ??= []).push({
        id: String(++count), name, range: rangeName(range), ...(!hasHeader && { header: false }), ...(hasTotals && { totals: true }), columns: headers.map((header, i) => ({ name: hasHeader ? header : `Column${i + 1}` })),
        ...((shows || plain.columns) && hasHeader && { filter: { ...plain, range: rangeName(hasTotals ? { ...range, bottom: range.bottom - 1 } : range) } }), ...(sort && { sort }), ...rest(element),
      });
    } else names.push({ name: asName(name), formula: areaName(areaOf(range, true, { sheet: place.sheet })), extra: serialize(element) });
  }
  return { sheets: result, names };
}

// ---- writing ----

const TOPS_BACK = ({ percent, bottom }: Of<'top'>): string => `${bottom ? 'bottom' : 'top'} ${percent ? 'percent' : 'values'}`;

function writeColumn(field: number, column: FilterColumn, isAlone: boolean, rgb: (color: Color) => string): XmlElement | undefined {
  const condition = (operator: string, value: string, more: Record<string, string> = {}, children: readonly XmlElement[] = []): XmlElement =>
    xml('table:filter-condition', { 'table:field-number': field, 'table:value': value, 'table:operator': operator, ...more }, children);
  switch (column.type) {
    case 'values': {
      const values = [...column.values, ...(column.blanks ? [''] : [])];
      const one = (value: string): XmlElement => (value ? condition('=', value) : condition('empty', ''));
      if (values.length === 1) return one(values[0]!);
      // Of a set Excel takes the first value only. LibreOffice reads two conditions as well, but writes no more of them as .xlsx,
      // and passes over them where another column has a condition too.
      if (values.length === 2 && isAlone) return xml('table:filter-or', null, values.map(one));
      return values.length ? condition('=', values[0]!, {}, values.map((value) => xml('table:filter-set-item', { 'table:value': value }))) : undefined;
    }
    case 'top': return condition(TOPS_BACK(column), String(column.count), { 'table:data-type': 'number' });
    case 'custom': {
      const list = column.conditions.map(({ operator, value }) => {
        const [, before, inner = '', after] = /^(\*?)([^*?]*)(\*?)$/.exec(value) ?? [], isPart = Boolean(before || after) && (operator === 'equal' || operator === 'notEqual');
        if (value === '') return condition(operator === 'notEqual' ? '!empty' : 'empty', '');
        if (/^(equal|notEqual)$/.test(operator) && !isPart && /[*?]/.test(value)) return condition(operator === 'equal' ? 'match' : '!match', asExpression(value));
        if (isPart) return condition(`${operator === 'notEqual' ? '!' : ''}${before && after ? 'contains' : before ? 'ends' : 'begins'}`, inner);
        const isNumber = Number.isFinite(Number(value));
        return condition(COMPARISONS.write(operator) ?? '=', value, isNumber ? { 'table:data-type': 'number' } : {});
      });
      return list.length === 1 ? list[0] : list.length ? xml(column.and ? 'table:filter-and' : 'table:filter-or', null, list) : undefined;
    }
    case 'color': {
      const isText = column.cellColor === false, shown = isText ? column.format?.font?.color : column.format?.fill?.type === 'pattern' ? column.format.fill.color : undefined;
      return shown && condition('=', `#${rgb(shown).toLowerCase()}`, { 'loext:data-type': isText ? 'text-color' : 'background-color' });
    }
    default: return undefined;
  }
}

function writeFilter(filter: AutoFilter | undefined, rgb: (color: Color) => string): XmlElement | undefined {
  const columns = Object.entries(filter?.columns ?? {}), written = columns.flatMap(([field, column]) => writeColumn(Number(field), column, columns.length === 1, rgb) ?? []);
  const flat = written.flatMap((one) => (one.name === 'table:filter-and' ? [...elements(one)] : [one]));
  return written.length ? xml('table:filter', null, flat.length === 1 ? flat[0] : xml('table:filter-and', null, flat)) : undefined;
}

function writeSort(sort: SortState | undefined, range: CellRange): XmlElement | undefined {
  const keys = sort?.keys.flatMap(({ range: at, descending }) => {
    const place = parseRange(at), field = place && (sort.byColumn ? place.top - range.top : place.left - range.left);
    return field !== undefined && field >= 0 ? [xml('table:sort-by', { 'table:field-number': field, 'table:data-type': 'automatic', 'table:order': descending ? 'descending' : undefined })] : [];
  });
  return keys?.length ? xml('table:sort', { 'table:case-sensitive': sort!.caseSensitive ? 'true' : undefined }, keys) : undefined;
}

export function writeDatabases(sheets: readonly Sheet[], names: readonly DefinedName[], rgb: (color: Color) => string): XmlElement | undefined {
  const written = sheets.flatMap(({ name, filter, sort, tables = [] }) => {
    // It has no name. Excel leaves out the filter of one that LibreOffice names '__Anonymous_Sheet_DB__0'.
    const range = parseRange(filter?.range ?? sort?.range ?? ''), order = filter?.sort ?? sort, hasHeader = filter !== undefined;
    return [
      ...tables.flatMap((table): XmlElement[] => {
        const at = parseRange(table.range), [kept] = table.extra ? parseKept(table.extra).filter(({ name: kind }) => kind === 'table:database-range') : [];
        return at ? [xml('table:database-range', {
          'table:name': table.name, 'table:target-range-address': addressOf(at, name), 'table:contains-header': table.header === false ? 'false' : undefined, 'table:display-filter-buttons': table.filter && hasButtons(table.filter) ? 'true' : undefined,
          'calcext:contains-footer': table.totals ? 'true' : undefined, ...kept?.attributes,
        }, arranged([...(kept?.children.filter(isElement) ?? []), writeFilter(table.filter, rgb), writeSort(table.sort ?? table.filter?.sort, at)]))] : [];
      }),
      ...(range && (filter || sort) ? [xml('table:database-range', {
        'table:target-range-address': addressOf(range, name), 'table:contains-header': hasHeader ? undefined : 'false', 'table:display-filter-buttons': filter && hasButtons(filter) ? 'true' : undefined,
      }, writeFilter(filter, rgb), writeSort(order, range))] : []),
    ];
  });
  const kept = names.flatMap(({ name, formula, extra }) => {
    const [element] = extra ? parseKept(extra).filter(({ name: kind }) => kind === 'table:database-range') : [], place = element && splitPlace(formula);
    return element && place ? [{ ...element, attributes: { ...element.attributes, ...(asName(element.attributes['table:name'] ?? '') !== name && { 'table:name': name }), 'table:target-range-address': addressOf(place.range, place.sheet) } }] : [];
  });
  return written.length || kept.length ? xml('table:database-ranges', null, written, kept) : undefined;
}

// In the order of the schema
const ORDER = ['table:database-source-sql', 'table:database-source-table', 'table:database-source-query', 'table:filter', 'table:sort', 'table:subtotal-rules'];
const arranged = (list: readonly (XmlElement | undefined)[]): XmlElement[] => list.filter((element) => element !== undefined).sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name));

function splitPlace(formula: string): { readonly sheet: string; readonly range: CellRange } | undefined {
  const at = formula.lastIndexOf('!'), range = parseRange(formula.slice(at + 1).replaceAll('$', '')), sheet = formula.slice(0, at).replace(/^'(.*)'$/s, '$1').replaceAll("''", "'");
  return at > 0 && range ? { sheet, range } : undefined;
}
