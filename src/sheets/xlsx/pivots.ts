// Pivot tables and the data they are of. Both are kept as XML, for they are shown as their cells were last written; what the
// model knows of them (where they are, what they are of) is put into that XML again when it is written.
import { equal } from '../../core/equal.ts';
import { attribute, child, elements, xml, type XmlElement } from '../../core/package/xml.ts';
import type { ErrorCode, PivotCache, PivotTable, Scalar } from '../model.ts';
import { prefixName, scanPrefix } from '../refs.ts';
import { attributesOf, escapeInline, flag, isYes, readFields, text, unescape, writeFields, type Fields } from './fields.ts';

const STYLE: Fields<NonNullable<PivotTable['style']>> = {
  name: ['name', text], rowHeaders: ['showRowHeaders', flag], columnHeaders: ['showColHeaders', flag], rowStripes: ['showRowStripes', flag], columnStripes: ['showColStripes', flag],
};

// `keep` turns the element into text, with what it refers to; `code` is that of a number format.
export function readPivotTable(root: XmlElement, cache: string | undefined, keep: (element: XmlElement) => string, code: (id: number) => string | undefined): PivotTable {
  const fields = (list: string, name: string, key: string): number[] => [...elements(child(root, list), name)].map((field) => Number(attribute(field, key) ?? 0));
  const rowFields = fields('x:rowFields', 'x:field', 'x'), columnFields = fields('x:colFields', 'x:field', 'x'), pageFields = fields('x:pageFields', 'x:pageField', 'fld');
  const dataFields = [...elements(child(root, 'x:dataFields'), 'x:dataField')].map(({ attributes: { name, fld = '0', subtotal, numFmtId } }) => {
    const number = numFmtId === undefined ? undefined : code(Number(numFmtId));
    return { ...(name !== undefined && { name: unescape(name) }), field: Number(fld), ...(subtotal && subtotal !== 'sum' && { function: subtotal }), ...(number && { number }) };
  });
  const style = child(root, 'x:pivotTableStyleInfo');
  return {
    name: unescape(attribute(root, 'name') ?? ''), range: attribute(child(root, 'x:location'), 'ref') ?? 'A1', ...(cache !== undefined && { cache }),
    ...(rowFields.length && { rowFields }), ...(columnFields.length && { columnFields }), ...(pageFields.length && { pageFields }), ...(dataFields.length && { dataFields }),
    ...(style && { style: readFields(style, STYLE) }), xml: keep(root),
  };
}

// `kept` holds the XML it was read from. Without, there is nothing to write: the model does not say enough to make one.
export function writePivotTable({ name, range, style }: PivotTable, cacheId: number, kept: XmlElement | undefined): XmlElement | undefined {
  const root = child(kept, 'x:pivotTableDefinition');
  return root && {
    ...root, attributes: { ...root.attributes, name: escapeInline(name), cacheId: String(cacheId) },
    children: root.children.map((node) => {
      if (typeof node !== 'object' || !('name' in node)) return node;
      if (node.name === 'x:location') return { ...node, attributes: { ...node.attributes, ref: range } };
      return node.name === 'x:pivotTableStyleInfo' && style && !equal(style, readFields(node, STYLE)) ? xml(node.name, { ...without(node.attributes, attributesOf(STYLE)), ...writeFields(style, STYLE) }) : node;
    }),
  };
}

const without = (attributes: Readonly<Record<string, string>>, names: readonly string[]): Record<string, string> =>
  Object.fromEntries(Object.entries(attributes).filter(([name]) => !names.includes(name)));

// ---- caches ----

// Without the reference to its records, which the model has beside it.
export const withoutRecords = (root: XmlElement): XmlElement => ({ ...root, attributes: without(root.attributes, ['r:id']) });

export function readPivotCache(root: XmlElement, keep: (element: XmlElement) => string, records: string | undefined): PivotCache {
  const source = child(root, 'x:cacheSource', 'x:worksheetSource'), { name, ref, sheet, 'r:id': book } = source?.attributes ?? {};
  const place = book !== undefined ? undefined : name === undefined && ref === undefined ? undefined : (sheet === undefined ? '' : prefixName({ sheet: unescape(sheet) })) + (ref ?? unescape(name!));
  const fields = [...elements(child(root, 'x:cacheFields'), 'x:cacheField')].map((field) => {
    const items = [...elements(child(field, 'x:sharedItems'))].flatMap(readItem);
    return { name: unescape(attribute(field, 'name') ?? ''), ...(items.length && { items }) };
  });
  return { ...(place !== undefined && { source: place }), fields, xml: keep(withoutRecords(root)), ...(records !== undefined && { records }) };
}

function readItem({ name, attributes: { v = '' } }: XmlElement): (Scalar | null)[] {
  if (name === 'x:m') return [null];
  if (name === 'x:n') return [Number(v)];
  if (name === 'x:b') return [isYes(v)];
  if (name === 'x:e') return [{ error: v as ErrorCode }];
  return name === 'x:s' || name === 'x:d' ? [unescape(v)] : [];
}

// Where the data is: a range, a table, or a name.
export function sourceElement(source: string | undefined): XmlElement | undefined {
  if (source === undefined) return undefined;
  const prefix = scanPrefix(source, 0), what = source.slice(prefix?.end ?? 0);
  if (prefix?.sheet.book !== undefined || !what) return undefined;
  return xml('x:worksheetSource', {
    ...(/^\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/i.test(what) ? { ref: what } : { name: escapeInline(what) }), ...(prefix && { sheet: escapeInline(prefix.sheet.sheet ?? '') }),
  });
}

export function writePivotCache({ source }: PivotCache, records: string | undefined, kept: XmlElement | undefined): XmlElement | undefined {
  const root = child(kept, 'x:pivotCacheDefinition');
  if (!root) return undefined;
  const place = sourceElement(source)?.attributes;
  return {
    ...root, attributes: { ...root.attributes, ...(records !== undefined && { 'r:id': records }) },
    children: root.children.map((node) => (typeof node !== 'object' || !('name' in node) || node.name !== 'x:cacheSource' || !place ? node
      : { ...node, children: node.children.map((inner) => (typeof inner === 'object' && 'name' in inner && inner.name === 'x:worksheetSource' && !inner.attributes['r:id'] && !equal(inner.attributes, place) ? xml(inner.name, place) : inner)) })),
  };
}

