// The saved ADO rows behind linked shape data. The XML has two sets of names. A DataColumn's
// ColumnNameID names the field in ADO, and its Name names a Property row on the linked shapes.
// There is no need to open the associated data connection to inspect or change the saved rows.
import type { Edit, Path } from '../../core/document/op.ts';
import { Draft } from '../../core/drawing/edit/draft.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import { DocumentError } from '../../core/error.ts';
import { child, elements, isElement, parseXml, writeXml, type XmlElement, type XmlNode } from '../../core/package/xml.ts';
import { currencyOf, currencyText, storedCurrency } from '../formula/currency.ts';
import { daysOf } from '../formula/dates.ts';
import { placeOf } from '../formula/parse.ts';
import { cellValue } from '../formula/value.ts';
import type { Cell, VisioDocument } from '../model.ts';
import type { SheetView } from '../resolve/sheets.ts';
import { ROW_ID, rowsIn } from '../vsdx/ado.ts';
import { DOCUMENT_PART, typeOf } from '../vsdx/names.ts';
import { nothing, pathTo, plain, viewAt } from './context.ts';
import { setByHand } from './redirect.ts';

export interface RecordsetColumn {
  readonly id: string;                     // ColumnNameID, the key in values
  readonly property: string;               // default universal name of the linked shape data
  readonly label: string;
}

export interface RecordsetRow {
  readonly id: string;                     // RowID, independent of its position
  readonly values: Readonly<Record<string, string>>; // as saved, missing for null
  readonly links: readonly { readonly page: string; readonly shape: string }[];
}

export interface Recordset {
  readonly id: string;
  readonly name: string;
  readonly columns: readonly RecordsetColumn[];
  readonly rows: readonly RecordsetRow[];
}

export interface RecordsetChange {
  readonly id: string;                     // RowID
  readonly values: Readonly<Record<string, string | number | boolean | null>>;
}

interface Field {
  readonly column: RecordsetColumn;
  readonly attribute: string;
  readonly type: number;
  readonly currency: number;
}

interface Index {
  readonly path: string;
  readonly list: XmlElement;
  readonly set: XmlElement;
}

interface Saved {
  readonly index: Index;
  readonly part: string;
  readonly root: XmlElement;
  readonly data: XmlElement;
  readonly fields: ReadonlyMap<string, Field>;
  readonly rows: ReadonlyMap<string, XmlElement>;
  readonly links: ReadonlyMap<string, RecordsetRow['links']>;
  readonly all: boolean;
  readonly id: string;
  readonly name: string;
}

const NAME = /^[\p{L}_][\p{L}\p{M}\p{N}_.-]*$/u;

function saved(part: string, index: Index, root: XmlElement): Saved | undefined {
  const { set } = index, { ID: id, Name: name, RefreshOverwriteAll: overwrite } = set.attributes;
  const values = rowsIn(root);
  if (!id || root.name !== 'xml' || !values) return undefined;
  const { data, rows, aliases, rowId } = values;
  const fields = new Map<string, Field>(), used = new Set([rowId, ROW_ID, 'xmlns']);
  for (const { attributes } of elements(child(set, 'vis:DataColumns'), 'vis:DataColumn')) {
    const { ColumnNameID: key, Name: property, Label: label, DataType: type, Currency: currency } = attributes;
    if (!key || !property) continue;
    const attribute = aliases.get(key) ?? key;
    if (!NAME.test(attribute) || used.has(attribute) || fields.has(key)) continue;
    used.add(attribute);
    fields.set(key, { column: { id: key, property, label: label ?? key }, attribute, type: Number(type ?? 0), currency: Number(currency ?? -1) });
  }
  const links = new Map<string, { page: string; shape: string }[]>();
  for (const { attributes: { PageID: page, ShapeID: shape, RowID: row } } of elements(set, 'vis:RowMap')) {
    if (page && shape && row) (links.get(row) ?? links.set(row, []).get(row)!).push({ page, shape });
  }
  return { index, part, root, data, rows, fields, links, id, name: name ?? id, all: overwrite === '1' || overwrite === 'true' };
}

function parse(bytes: Uint8Array): XmlElement | undefined {
  try { return parseXml(bytes); }
  catch (error) { if (!(error instanceof DocumentError)) throw error; return undefined; }
}

// Keep just the mappings handy. The much larger saved rows are only loaded
// when they are needed, never when a page or shape is copied or removed.
const indexes = new WeakMap<Uint8Array, XmlElement | null>();
function indexOf(bytes: Uint8Array): XmlElement | undefined {
  let index = indexes.get(bytes);
  if (index === undefined) indexes.set(bytes, index = parse(bytes) ?? null);
  return index ?? undefined;
}

function* stored({ kept }: VisioDocument, id?: string): Generator<Saved> {
  if (!kept) return;
  for (const [path, list] of Object.entries(kept.parts)) {
    if (list.from?.source !== DOCUMENT_PART || list.from.type !== 'recordsets') continue;
    const targets = new Map(list.relationships?.filter((link) => !link.external && link.type === 'recordset').map((link) => [link.id, link.target]));
    const doc = indexOf(list.data);
    if (!doc) continue;
    for (const set of elements(doc, 'vis:DataRecordSet')) {
      if (id !== undefined && set.attributes['ID'] !== id) continue;
      const rel = child(set, 'vis:Rel')?.attributes['r:id'], part = rel && targets.get(rel);
      if (!part) continue;
      const file = entryOf(kept.parts, part);
      if (file?.type !== typeOf('recordset')) continue;
      const root = parse(file.data), one = root && saved(part, { path, list: doc, set }, root);
      if (one) yield one;
    }
  }
}

type LinkChange = { readonly remove: (page: string, shape: string) => boolean } | { readonly source: string; readonly copy: string };

// Shape IDs are local to a page. Visio allows several shapes to share a row
// (Page.GetShapesLinkedToDataRow). Keep its primary key until the last link
// disappears (MS-VSDX 2.3.4.2.83).
function mapped(set: XmlElement, change: LinkChange): XmlElement {
  const removed = new Set<string>(), kept = new Set<string>(), nodes: XmlNode[] = [];
  let changed = false;
  for (const node of set.children) {
    if (!isElement(node) || (node.name !== 'vis:RowMap' && node.name !== 'vis:RefreshConflict')) { nodes.push(node); continue; }
    const { PageID: page, ShapeID: shape, RowID: row } = node.attributes;
    if (!page || !shape || !row) { nodes.push(node); continue; }
    if ('remove' in change && change.remove(page, shape)) {
      if (node.name === 'vis:RowMap') removed.add(row);
      changed = true;
      continue;
    }
    nodes.push(node);
    if (node.name === 'vis:RowMap') {
      kept.add(row);
      if ('copy' in change && page === change.source) {
        nodes.push({ ...node, attributes: { ...node.attributes, PageID: change.copy } });
        changed = true;
      }
    }
  }
  if (!changed) return set;
  for (const row of kept) removed.delete(row);
  if (!removed.size) return { ...set, children: nodes };
  return { ...set, children: nodes.map((node) => {
    if (!isElement(node) || node.name !== 'vis:PrimaryKey') return node;
    return { ...node, children: node.children.filter((key) => !isElement(key) || key.name !== 'vis:RowKeyValue' || !removed.has(key.attributes['RowID'] ?? '')) };
  }) };
}

export function changeRecordsetLinks(draft: Draft<VisioDocument>, change: LinkChange): void {
  const kept = draft.get<VisioDocument['kept']>(['kept']);
  if (!kept) return;
  for (const [path, file] of Object.entries(kept.parts)) {
    if (file.from?.source !== DOCUMENT_PART || file.from.type !== 'recordsets') continue;
    const index = indexOf(file.data);
    if (!index) continue;
    const children = index.children.map((node) => isElement(node) && node.name === 'vis:DataRecordSet' ? mapped(node, change) : node);
    if (children.some((one, i) => one !== index.children[i])) draft.set(['kept', 'parts', path, 'data'], new TextEncoder().encode(writeXml({ ...index, children })));
  }
}

/** Inspect the rows saved with a drawing. No network request is made. Connection details stay private. */
export function recordsetsIn(drawing: VisioDocument): Recordset[] {
  return Array.from(stored(drawing), ({ id, name, rows, links, fields }) => ({
    id, name, columns: Array.from(fields.values(), ({ column }) => column),
    rows: Array.from(rows, ([key, row]) => {
      const values: Record<string, string> = {};
      for (const { attribute, column } of fields.values()) {
        const value = entryOf(row.attributes, attribute);
        if (value !== undefined) setEntry(values, column.id, value);
      }
      return { id: key, values, links: links.get(key) ?? [] };
    }),
  }));
}

// ADO stores text, even for a number. The shape has its own data type (MS-VSDX 2.5.9.3).
function propertyValue(value: string | null, field: Field, type: number, old: Cell | undefined): Cell {
  if (value === null || value === '' || ![2, 3, 5, 6, 7].includes(type)) return { value: value ?? '', unit: 'STR' };
  const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value));
  if (type === 2 || type === 6) {
    if (numeric) return plain(Number(value), old?.unit === 'STR' ? undefined : old?.unit ?? (type === 6 ? 'ED' : undefined));
  } else if (type === 3) {
    if (/^(true|false|-?1|0)$/i.test(value)) return plain(/^(true|-?1)$/i.test(value) ? 1 : 0, 'BOOL');
  } else if (type === 5) {
    const days = numeric ? Number(value) : daysOf(value);
    if (days !== undefined && Math.abs(days) < 3e6) {
      const stamp = String(cellValue(days, 'DATE'));
      if (numeric || (value.length === 10 || value.length === 16 || value.length === 19) && stamp.startsWith(value)) return { value: stamp, unit: 'DATE' };
    }
  } else {
    const before = old?.unit === 'CY' && old.value !== undefined ? storedCurrency(old.value) : undefined;
    const currency = currencyOf(value, before?.currency ?? field.currency);
    if (currency) return { value: currencyText(currency), unit: 'CY' };
  }
  throw new RangeError(`Invalid value for the linked property ${field.column.property}`);
}

// Linking an existing template can reuse a property with a matching label, even when the
// recordset calls the field _VisDM_Network_Name and the shape calls it NetworkName. Only a
// uniquely labelled, explicitly linked property is a candidate. The label can be on a master.
const labels = new WeakMap<SheetView, Map<string, string | undefined>>();
function propertyOn(view: SheetView, { property, label }: RecordsetColumn): string | undefined {
  if (view.hasRow('Property', property)) return property;
  if (!property.startsWith('_VisDM_') || !label) return undefined;
  let known = labels.get(view);
  if (!known) {
    known = new Map();
    for (const row of view.rows('Property')) {
      if (!view.is(placeOf('DataLinked', 'Property', row))) continue;
      const name = view.string(placeOf('Label', 'Property', row));
      if (name) known.set(name, known.has(name) ? undefined : row);
    }
    labels.set(view, known);
  }
  return known.get(label);
}

function updateProperty(draft: Draft<VisioDocument>, path: Path, view: SheetView, field: Field, all: boolean, value: string | null): void {
  const property = propertyOn(view, field.column);
  if (property === undefined || (!all && !view.is(placeOf('DataLinked', 'Property', property)))) return;
  const place = placeOf('Value', 'Property', property), type = view.number(placeOf('Type', 'Property', property), field.type);
  // MS-VSDX 2.2.10.3 gives the linked value directly to the referenced property.
  setByHand(draft, path, view, place, propertyValue(value, field, type, view.find(place)?.cell), true);
}

// The recordset index stores a separate copy of each primary key. Update only the
// edited fields of linked rows. Other keys may have been formatted by the data source.
function updateKeys(draft: Draft<VisioDocument>, saved: Saved, edited: ReadonlyMap<XmlElement, XmlElement>): void {
  const { path, list, set } = saved.index;
  let changed = false;
  const keys = set.children.map((key) => {
    if (!isElement(key) || key.name !== 'vis:PrimaryKey') return key;
    const field = saved.fields.get(key.attributes['ColumnNameID'] ?? '');
    if (!field) return key;
    return { ...key, children: key.children.map((node) => {
      if (!isElement(node) || node.name !== 'vis:RowKeyValue') return node;
      const before = saved.rows.get(node.attributes['RowID'] ?? ''), after = before && edited.get(before);
      if (!before || !after) return node;
      const next = entryOf(after.attributes, field.attribute);
      if (entryOf(before.attributes, field.attribute) === next) return node;
      changed = true;
      return { ...node, attributes: { ...node.attributes, Value: next ?? 'Null' } };
    }) };
  });
  if (!changed) return;
  const updated = { ...list, children: list.children.map((one) => one === set ? { ...set, children: keys } : one) };
  draft.set(['kept', 'parts', path, 'data'], new TextEncoder().encode(writeXml(updated)));
}

/**
 * Change saved rows by ID without contacting a data source. Keys in values are ColumnNameIDs.
 * A null clears a field. Text is literal, dates are ISO strings. Pass the returned edit through
 * settled so that formulas, labels and data graphics depending on the linked properties recalculate.
 */
export function updateRecordset<S>(drawing: VisioDocument, selection: S, id: string, changes: readonly RecordsetChange[]): Edit<S> {
  const [set, duplicate] = stored(drawing, id);
  if (!set || duplicate) throw new RangeError(`No unique saved recordset ${id}`);
  const draft = new Draft(drawing), pages = new Map(drawing.pages.map((page, i) => [page.id, i]));
  const edited = new Map<XmlElement, XmlElement>();
  for (const change of changes) {
    const row = set.rows.get(change.id);
    if (!row) throw new RangeError(`No row ${change.id} in recordset ${id}`);
    const previous = edited.get(row) ?? row;
    let attributes: Record<string, string> | undefined, linked: { path: Path; view: SheetView }[] | undefined;
    for (const [key, supplied] of Object.entries(change.values)) {
      const field = set.fields.get(key);
      if (!field) throw new RangeError(`No field ${key} in recordset ${id}`);
      if (typeof supplied === 'number' && !Number.isFinite(supplied)) throw new RangeError(`Invalid value for field ${key}`);
      const value = supplied === null ? null : typeof supplied === 'boolean' ? String(Number(supplied)) : String(supplied);
      if (value && (!value.isWellFormed() || /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(value))) throw new RangeError(`Invalid XML text for field ${key}`);
      if ((entryOf(previous.attributes, field.attribute) ?? null) === value) continue;
      attributes ??= { ...previous.attributes };
      if (value === null) delete attributes[field.attribute];
      else setEntry(attributes, field.attribute, value);
      linked ??= (set.links.get(change.id) ?? []).flatMap(({ page, shape }) => {
        const index = pages.get(page), path = index !== undefined && pathTo(drawing, ['pages', index], shape), view = path && viewAt(drawing, path);
        return view && path ? [{ path, view }] : [];
      });
      for (const { path, view } of linked) updateProperty(draft, path, view, field, set.all, value);
    }
    if (attributes) edited.set(row, { ...row, attributes });
  }
  if (!edited.size) return nothing(selection);
  const data = { ...set.data, children: set.data.children.map((node) => isElement(node) ? edited.get(node) ?? node : node) };
  const root = { ...set.root, children: set.root.children.map((node) => node === set.data ? data : node) };
  draft.set(['kept', 'parts', set.part, 'data'], new TextEncoder().encode(writeXml(root)));
  updateKeys(draft, set, edited);
  return { ops: draft.ops, selection };
}
